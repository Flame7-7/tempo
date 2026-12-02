import { VirtualClock } from '../core/clock';
import { Scheduler, timerDelay } from '../core/scheduler';
import type { ClockSample } from '../shared/protocol';

interface PendingTimer {
  callback: () => void;
  due: number;
  nesting: number;
  interval?: number;
}

interface PendingIdle {
  callback: IdleRequestCallback;
  due?: number;
}

type BrowserRealm = Pick<typeof globalThis, 'Date' | 'performance' | 'reportError'> & Pick<Window,
  'setTimeout' | 'clearTimeout' | 'setInterval' | 'clearInterval' | 'requestAnimationFrame'
  | 'cancelAnimationFrame' | 'requestIdleCallback' | 'cancelIdleCallback'>;

function isNativeRate(sample: ClockSample): boolean {
  return sample.speed === 1 && Math.abs(sample.nativeEpoch - sample.virtualEpoch) < 0.01;
}

export function installClock(initial?: ClockSample) {
  const realm = globalThis as unknown as BrowserRealm;
  const native = {
    Date: realm.Date,
    now: realm.performance.now.bind(realm.performance),
    timeOrigin: realm.performance.timeOrigin,
    timeout: realm.setTimeout.bind(realm),
    clearTimeout: realm.clearTimeout.bind(realm),
    interval: realm.setInterval.bind(realm),
    clearInterval: realm.clearInterval.bind(realm),
    frame: realm.requestAnimationFrame?.bind(realm),
    cancelFrame: realm.cancelAnimationFrame?.bind(realm),
    idle: realm.requestIdleCallback?.bind(realm),
    cancelIdle: realm.cancelIdleCallback?.bind(realm),
    report: realm.reportError.bind(realm),
  };
  const sample = initial && !isNativeRate(initial) ? initial : undefined;
  const virtualOrigin = sample ? Math.min(native.timeOrigin, sample.virtualEpoch) : native.timeOrigin;
  const clock = new VirtualClock(native.now, sample && {
    speed: sample.speed,
    native: sample.nativeEpoch - native.timeOrigin,
    virtual: sample.virtualEpoch - virtualOrigin,
  });
  const installedAt = clock.now();
  const scheduler = new Scheduler(clock, native);
  let controlled = sample !== undefined;
  let nesting = 0;
  const pendingTimers = new Map<number, PendingTimer>();
  const pendingFrames = new Map<number, FrameRequestCallback>();
  const pendingIdles = new Map<number, PendingIdle>();
  const adoptedTimers = new Map<number, number>();
  const adoptedFrames = new Map<number, number>();
  const adoptedIdles = new Map<number, number>();

  function now(): number {
    return controlled ? clock.now() : native.now();
  }

  function dateNow(): number {
    return Math.trunc(virtualOrigin + now());
  }

  const dateToString = native.Date.prototype.toString;
  const date = new Proxy(native.Date, {
    apply(target) {
      return Reflect.apply(dateToString, new target(dateNow()), []);
    },
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length ? args : [dateNow()], newTarget);
    },
  });
  Object.defineProperty(date, 'now', { value: dateNow });
  Object.defineProperty(date.prototype, 'constructor', { value: date });
  realm.Date = date;
  Object.defineProperty(realm.performance, 'now', { value: now, writable: true, configurable: true });
  if (virtualOrigin !== native.timeOrigin) {
    Object.defineProperty(realm.performance, 'timeOrigin', { value: virtualOrigin, configurable: true });
  }

  function timer(handler: (...args: unknown[]) => unknown, delay: number, args: unknown[], repeat: boolean): number {
    const callback = () => Reflect.apply(handler, realm, args);
    if (controlled) return scheduler.timer(callback, delay, repeat);
    const pending: PendingTimer = {
      callback,
      due: native.now() + timerDelay(delay, nesting),
      nesting: nesting + 1,
      interval: repeat ? delay : undefined,
    };
    const id = (repeat ? native.interval : native.timeout)(() => {
      if (repeat) {
        pending.due = native.now() + timerDelay(delay, pending.nesting);
        pending.nesting++;
      } else {
        pendingTimers.delete(id);
      }
      const previous = nesting;
      nesting = repeat ? pending.nesting - 1 : pending.nesting;
      try {
        callback();
      } finally {
        nesting = previous;
      }
    }, delay);
    pendingTimers.set(id, pending);
    return id;
  }

  realm.setTimeout = function setTimeout(handler, delay, ...args) {
    if (arguments.length === 0) return Reflect.apply(native.timeout, undefined, []);
    if (typeof handler !== 'function') return native.timeout(handler, delay, ...args);
    return timer(handler as (...args: unknown[]) => unknown, (delay ?? 0) | 0, args, false);
  };
  realm.setInterval = function setInterval(handler, delay, ...args) {
    if (arguments.length === 0) return Reflect.apply(native.interval, undefined, []);
    if (typeof handler !== 'function') return native.interval(handler, delay, ...args);
    return timer(handler as (...args: unknown[]) => unknown, (delay ?? 0) | 0, args, true);
  };

  function clearTimer(id = 0): void {
    const key = id | 0;
    const adopted = adoptedTimers.get(key);
    if (adopted !== undefined) {
      adoptedTimers.delete(key);
      scheduler.clearTimer(adopted);
    } else if (!controlled || !scheduler.clearTimer(key)) {
      pendingTimers.delete(key);
      native.clearTimeout(key);
    }
  }
  realm.clearTimeout = clearTimer;
  realm.clearInterval = clearTimer;
  const { frame, idle } = native;
  if (frame) {
    realm.requestAnimationFrame = function requestAnimationFrame(callback) {
      if (typeof callback !== 'function') return frame(callback);
      if (controlled) return scheduler.requestFrame(callback);
      const id = frame((timestamp) => {
        pendingFrames.delete(id);
        callback(timestamp);
      });
      pendingFrames.set(id, callback);
      return id;
    };
    realm.cancelAnimationFrame = function cancelAnimationFrame(id) {
      const key = id >>> 0;
      if (!controlled) {
        pendingFrames.delete(key);
        native.cancelFrame?.(key);
      } else {
        scheduler.cancelFrame(adoptedFrames.get(key) ?? key);
        adoptedFrames.delete(key);
      }
    };
  }
  if (idle) {
    realm.requestIdleCallback = function requestIdleCallback(callback, options) {
      if (typeof callback !== 'function') return idle(callback, options);
      if (options !== undefined && options !== null && typeof options !== 'object' && typeof options !== 'function') {
        return idle(callback, options);
      }
      const timeout = options?.timeout;
      if (controlled) return scheduler.requestIdle(callback, timeout === undefined ? undefined : timeout >>> 0);
      const delay = timeout === undefined ? undefined : timeout >>> 0;
      const due = delay === undefined ? undefined : native.now() + delay;
      const id = idle((deadline) => {
        pendingIdles.delete(id);
        callback(deadline);
      }, delay === undefined ? undefined : { timeout: delay });
      pendingIdles.set(id, { callback, due });
      return id;
    };
    realm.cancelIdleCallback = function cancelIdleCallback(id) {
      const key = id >>> 0;
      if (!controlled) {
        pendingIdles.delete(key);
        native.cancelIdle?.(key);
      } else {
        scheduler.cancelIdle(adoptedIdles.get(key) ?? key);
        adoptedIdles.delete(key);
      }
    };
  }

  function takeControl(): void {
    if (controlled) return;
    controlled = true;
    for (const [id, timer] of pendingTimers) {
      native.clearTimeout(id);
      const next = scheduler.adoptTimer(() => {
        if (timer.interval === undefined) adoptedTimers.delete(id);
        timer.callback();
      }, clock.at(timer.due), timer.nesting, timer.interval);
      adoptedTimers.set(id, next);
    }
    pendingTimers.clear();
    for (const [id, callback] of pendingFrames) {
      native.cancelFrame?.(id);
      const next = scheduler.requestFrame((timestamp) => {
        adoptedFrames.delete(id);
        callback(timestamp);
      });
      adoptedFrames.set(id, next);
    }
    pendingFrames.clear();
    for (const [id, idle] of pendingIdles) {
      native.cancelIdle?.(id);
      const timeout = idle.due === undefined ? undefined : Math.max(0, idle.due - native.now());
      const next = scheduler.requestIdle((deadline) => {
        adoptedIdles.delete(id);
        idle.callback(deadline);
      }, timeout);
      adoptedIdles.set(id, next);
    }
    pendingIdles.clear();
  }

  return {
    native,
    clock,
    elapsed: () => clock.now() - installedAt,
    setSpeed(speed: number) {
      if (speed === clock.speed) return;
      takeControl();
      clock.setSpeed(speed);
      scheduler.timingChanged();
    },
    step(ms: number) {
      scheduler.step(ms);
    },
    sample(): ClockSample {
      const sample = native.now();
      return {
        speed: clock.speed,
        nativeEpoch: native.timeOrigin + sample,
        virtualEpoch: virtualOrigin + clock.at(sample),
      };
    },
    sync(sample: ClockSample) {
      if (!controlled && isNativeRate(sample)) return;
      takeControl();
      clock.sync(sample.speed, sample.nativeEpoch - native.timeOrigin, sample.virtualEpoch - virtualOrigin);
      scheduler.timingChanged();
    },
  };
}

export type TempoRealm = ReturnType<typeof installClock>;
