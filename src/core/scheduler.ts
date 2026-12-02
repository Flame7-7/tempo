import type { VirtualClock } from './clock';

type Callback = () => void;
type Deadline = { didTimeout: boolean; timeRemaining: () => number };
type Job = {
  id: number;
  due: number;
  order: number;
  nesting: number;
  interval?: number;
  idle?: boolean;
  run: Callback;
};

const MAX_DELAY = 2 ** 31 - 1;
const FIRST_ID = 2 ** 30;
const MAX_STEP_CALLBACKS = 10_000;

/** Web IDL converts a timer delay to a signed 32-bit integer before clamping. */
export function timerDelay(delay: number, nesting: number): number {
  return Math.max(nesting > 5 ? 4 : 0, delay | 0);
}

function before(a: Job, b: Job): boolean {
  return a.due < b.due || (a.due === b.due && a.order < b.order);
}

class Queue {
  private readonly heap: Job[] = [];

  peek(): Job | undefined {
    return this.heap[0];
  }

  push(job: Job): void {
    let index = this.heap.length;
    this.heap.push(job);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      const item = this.heap[parent]!;
      if (!before(job, item)) break;
      this.heap[index] = item;
      index = parent;
    }
    this.heap[index] = job;
  }

  pop(): Job | undefined {
    const first = this.heap[0];
    const last = this.heap.pop();
    if (!last || this.heap.length === 0) return first;
    let index = 0;
    while (index * 2 + 1 < this.heap.length) {
      let child = index * 2 + 1;
      if (this.heap[child + 1] && before(this.heap[child + 1]!, this.heap[child]!)) child++;
      const item = this.heap[child]!;
      if (!before(item, last)) break;
      this.heap[index] = item;
      index = child;
    }
    this.heap[index] = last;
    return first;
  }

  compact(active: ReadonlyMap<number, Job>): void {
    if (this.heap.length <= 2 * active.size + 64) return;
    this.heap.length = 0;
    for (const job of active.values()) this.push(job);
  }
}

export interface Drivers {
  timeout(callback: Callback, delay: number): number;
  clearTimeout(id: number): void;
  frame?: (callback: (timestamp: number) => void) => number;
  cancelFrame?: (id: number) => void;
  idle?: (callback: (deadline: Deadline) => void) => number;
  cancelIdle?: (id: number) => void;
  report(error: unknown): void;
}

export class Scheduler {
  private readonly queue = new Queue();
  private readonly jobs = new Map<number, Job>();
  private readonly frames = new Map<number, (timestamp: number) => void>();
  private readonly idles = new Map<number, (deadline: Deadline) => void>();
  private nextId = FIRST_ID;
  private order = 0;
  private nesting = 0;
  private dispatchTime: number | undefined;
  private draining = false;
  private alarm: { id: number; due: number } | undefined;
  private frameId: number | undefined;
  private idleId: number | undefined;
  private frameCredit = 0;
  private previousFrame: number | undefined;

  constructor(readonly clock: VirtualClock, private readonly drivers: Drivers) {}

  private id(): number {
    while (true) {
      const id = this.nextId;
      this.nextId = id === MAX_DELAY ? FIRST_ID : id + 1;
      if (!this.jobs.has(id) && !this.frames.has(id) && !this.idles.has(id)) return id;
    }
  }

  private enqueue(job: Job): void {
    this.jobs.set(job.id, job);
    this.queue.push(job);
  }

  private nextJob(): Job | undefined {
    let job = this.queue.peek();
    while (job && this.jobs.get(job.id) !== job) {
      this.queue.pop();
      job = this.queue.peek();
    }
    return job;
  }

  private scheduleTimer(run: Callback, due: number, nesting: number, interval?: number): number {
    const id = this.id();
    this.enqueue({
      id,
      run,
      due,
      order: this.order++,
      nesting,
      interval,
    });
    this.refresh();
    return id;
  }

  timer(run: Callback, delay = 0, repeat = false): number {
    const due = (this.dispatchTime ?? this.clock.now()) + timerDelay(delay, this.nesting);
    return this.scheduleTimer(run, due, this.nesting + 1, repeat ? delay : undefined);
  }

  adoptTimer(run: Callback, due: number, nesting: number, interval?: number): number {
    return this.scheduleTimer(run, due, nesting, interval);
  }

  clearTimer(id: number): boolean {
    const job = this.jobs.get(id);
    if (!job || job.idle) return false;
    this.jobs.delete(id);
    this.queue.compact(this.jobs);
    this.refresh();
    return true;
  }

  requestFrame(run: (timestamp: number) => void): number {
    const id = this.id();
    this.frames.set(id, run);
    try {
      this.refresh();
    } catch (error) {
      this.frames.delete(id);
      throw error;
    }
    return id;
  }

  cancelFrame(id: number): void {
    this.frames.delete(id);
    this.refresh();
  }

  requestIdle(run: (deadline: Deadline) => void, timeout?: number): number {
    const id = this.id();
    this.idles.set(id, run);
    if (timeout !== undefined) {
      this.enqueue({
        id,
        due: (this.dispatchTime ?? this.clock.now()) + timeout,
        order: this.order++,
        nesting: 0,
        idle: true,
        run: () => this.runIdle(id, { didTimeout: true, timeRemaining: () => 0 }),
      });
    }
    this.refresh();
    return id;
  }

  cancelIdle(id: number): void {
    this.idles.delete(id);
    if (this.jobs.get(id)?.idle) this.jobs.delete(id);
    this.queue.compact(this.jobs);
    this.refresh();
  }

  timingChanged(): void {
    this.disarm();
    this.frameCredit = 0;
    this.previousFrame = undefined;
    this.refresh();
  }

  private invoke(run: Callback): void {
    try {
      run();
    } catch (error) {
      this.drivers.report(error);
    }
  }

  private runIdle(id: number, deadline: Deadline): void {
    const run = this.idles.get(id);
    if (!run) return;
    this.idles.delete(id);
    if (this.jobs.get(id)?.idle) this.jobs.delete(id);
    this.invoke(() => run(deadline));
  }

  private runJob(job: Job, step: boolean): void {
    this.queue.pop();
    if (job.interval === undefined) this.jobs.delete(job.id);
    this.nesting = job.nesting;
    this.dispatchTime = step ? job.due : undefined;
    try {
      this.invoke(job.run);
    } finally {
      this.nesting = 0;
      this.dispatchTime = undefined;
    }
    if (job.interval !== undefined && this.jobs.get(job.id) === job) {
      const delay = timerDelay(job.interval, job.nesting);
      // During a step, sub-millisecond spacing lets zero-delay repeats reach their nesting clamp.
      const due = step ? job.due + Math.max(delay, 0.001) : Math.max(job.due + delay, this.clock.now());
      this.enqueue({ ...job, due, order: this.order++, nesting: job.nesting + 1 });
    }
  }

  private runFrames(timestamp: number): void {
    for (const id of [...this.frames.keys()]) {
      const run = this.frames.get(id);
      this.frames.delete(id);
      if (run) this.invoke(() => run(timestamp));
    }
  }

  private tickFrames(timestamp: number): void {
    const speed = this.clock.speed;
    const previous = this.previousFrame ?? timestamp;
    const credit = this.frameCredit;
    const count = Math.floor(credit + speed + 1e-9);
    this.frameCredit = Math.max(0, credit + speed - count);
    this.previousFrame = timestamp;
    for (let i = 0; i < count && this.frames.size; i++) {
      const fraction = Math.min(1, (i + 1 - credit) / speed);
      this.runFrames(Math.max(0, this.clock.at(previous + (timestamp - previous) * fraction)));
    }
    if (!this.frames.size) {
      this.frameCredit = 0;
      this.previousFrame = undefined;
    }
  }

  step(ms?: number): void {
    if (this.clock.speed !== 0) return;
    const end = this.clock.step(ms);
    this.draining = true;
    try {
      let budget = MAX_STEP_CALLBACKS;
      let job = this.nextJob();
      while (job && job.due <= end && budget-- > 0) {
        this.runJob(job, true);
        job = this.nextJob();
      }
      this.runFrames(end);
    } finally {
      this.draining = false;
      this.refresh();
    }
  }

  private disarm(): void {
    if (this.alarm) this.drivers.clearTimeout(this.alarm.id);
    this.alarm = undefined;
  }

  private refresh(): void {
    if (this.draining) return;
    const speed = this.clock.speed;
    const job = speed > 0 ? this.nextJob() : undefined;
    if (this.alarm?.due !== job?.due) {
      this.disarm();
      if (job) {
        const delay = Math.min(MAX_DELAY, Math.max(0, Math.ceil((job.due - this.clock.now()) / speed)));
        const id = this.drivers.timeout(() => {
          this.alarm = undefined;
          const next = this.nextJob();
          if (this.clock.speed > 0 && next && next.due <= this.clock.now()) {
            this.draining = true;
            try {
              this.runJob(next, false);
            } finally {
              this.draining = false;
            }
          }
          this.refresh();
        }, delay);
        this.alarm = { id, due: job.due };
      }
    }
    if (speed > 0 && this.frames.size && this.frameId === undefined && this.drivers.frame) {
      this.frameId = this.drivers.frame((timestamp) => {
        this.frameId = undefined;
        if (this.clock.speed > 0) {
          this.draining = true;
          try {
            this.tickFrames(timestamp);
          } finally {
            this.draining = false;
          }
        }
        this.refresh();
      });
    } else if ((!speed || !this.frames.size) && this.frameId !== undefined) {
      this.drivers.cancelFrame?.(this.frameId);
      this.frameId = undefined;
    }
    if (speed > 0 && this.idles.size && this.idleId === undefined && this.drivers.idle) {
      this.idleId = this.drivers.idle((deadline) => {
        this.idleId = undefined;
        const id = this.idles.keys().next().value;
        if (this.clock.speed > 0 && id !== undefined) {
          this.runIdle(id, {
            didTimeout: false,
            timeRemaining: () => Math.max(0, deadline.timeRemaining() * this.clock.speed),
          });
        }
        this.refresh();
      });
    } else if ((!speed || !this.idles.size) && this.idleId !== undefined) {
      this.drivers.cancelIdle?.(this.idleId);
      this.idleId = undefined;
    }
  }
}
