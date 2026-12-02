import { describe, expect, it } from 'vitest';
import { VirtualClock } from '../../src/core/clock';
import { Scheduler } from '../../src/core/scheduler';

function pausedScheduler() {
  const clock = new VirtualClock(() => 0);
  clock.setSpeed(0);
  const scheduler = new Scheduler(clock, {
    timeout: () => 1,
    clearTimeout: () => {},
    report: (error) => { throw error; },
  });
  return { clock, scheduler };
}

describe('scheduler', () => {
  it('runs equal deadlines in insertion order, skipping canceled timers', () => {
    const { scheduler } = pausedScheduler();
    const fired: string[] = [];
    scheduler.timer(() => fired.push('first'), 5);
    const cancel = scheduler.timer(() => fired.push('canceled'), 5);
    scheduler.timer(() => fired.push('early'), 2);
    scheduler.timer(() => fired.push('second'), 5);
    expect(scheduler.clearTimer(cancel)).toBe(true);
    expect(scheduler.clearTimer(cancel)).toBe(false);
    scheduler.step(5);
    expect(fired).toEqual(['early', 'first', 'second']);
  });

  it('clamps nested zero-delay timers after level five', () => {
    const { scheduler } = pausedScheduler();
    let calls = 0;
    const again = () => {
      if (++calls < 8) scheduler.timer(again);
    };
    scheduler.timer(again);
    scheduler.step(1);
    expect(calls).toBe(6);
    scheduler.step(3);
    expect(calls).toBe(7);
    scheduler.step(4);
    expect(calls).toBe(8);
  });

  it('fires intervals through a step, supports self-cancellation and batches one frame', () => {
    const { scheduler } = pausedScheduler();
    let calls = 0;
    const times: number[] = [];
    const interval = scheduler.timer(() => {
      if (++calls === 3) scheduler.clearTimer(interval);
    }, 4, true);
    scheduler.requestFrame((now) => {
      times.push(now);
      scheduler.requestFrame((next) => times.push(next));
    });
    scheduler.step(16);
    expect(calls).toBe(3);
    expect(times).toEqual([16]);
    scheduler.step(16);
    expect(times).toEqual([16, 32]);
    expect(calls).toBe(3);
  });

  it('re-arms the native wake when the virtual rate changes', () => {
    let native = 0;
    let alarm: { callback: () => void; delay: number } | undefined;
    const clock = new VirtualClock(() => native);
    const scheduler = new Scheduler(clock, {
      timeout(callback, delay) {
        alarm = { callback, delay };
        return 1;
      },
      clearTimeout() { alarm = undefined; },
      report(error) { throw error; },
    });
    let runs = 0;
    scheduler.timer(() => runs++, 100);
    expect(alarm?.delay).toBe(100);
    native = 20;
    clock.setSpeed(0.25);
    scheduler.timingChanged();
    expect(alarm?.delay).toBe(320);
    native = 340;
    alarm?.callback();
    expect(runs).toBe(1);
  });

  it('scales repeating animation frame cadence and emits one frame per paused step', () => {
    let native = 0;
    let frame: ((timestamp: number) => void) | undefined;
    const clock = new VirtualClock(() => native);
    const scheduler = new Scheduler(clock, {
      timeout: () => 1,
      clearTimeout() {},
      frame(callback) { frame = callback; return 2; },
      cancelFrame() { frame = undefined; },
      report(error) { throw error; },
    });
    const times: number[] = [];
    const animate = (time: number) => {
      times.push(time);
      scheduler.requestFrame(animate);
    };
    clock.setSpeed(0.25);
    scheduler.requestFrame(animate);
    for (native = 16; native <= 64; native += 16) frame?.(native);
    expect(times).toEqual([16]);
    clock.setSpeed(0);
    scheduler.timingChanged();
    scheduler.step(16);
    expect(times).toEqual([16, 36]);
  });
});
