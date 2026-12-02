import { describe, expect, it } from 'vitest';
import { DEFAULT_STEP_MS, VirtualClock } from '../../src/core/clock';

describe('virtual clock', () => {
  it('rebases at every speed change and advances at the new rate', () => {
    let native = 15;
    const clock = new VirtualClock(() => native);
    native += 20;
    expect(clock.now()).toBe(35);
    clock.setSpeed(0.25);
    expect(clock.now()).toBe(35);
    native += 100;
    expect(clock.now()).toBe(60);
    clock.setSpeed(4);
    expect(clock.now()).toBe(60);
    native += 10;
    expect(clock.now()).toBe(100);
  });

  it('pauses, steps with fractional precision, and resumes without a jump', () => {
    let native = 0;
    const clock = new VirtualClock(() => native);
    clock.setSpeed(0);
    native = 1000;
    expect(clock.now()).toBe(0);
    expect(clock.step()).toBe(DEFAULT_STEP_MS);
    expect(clock.step(1000)).toBe(1000 + DEFAULT_STEP_MS);
    clock.setSpeed(1);
    native += 100;
    expect(clock.now()).toBeCloseTo(1100 + DEFAULT_STEP_MS);
    expect(clock.step()).toBe(clock.now());
  });

  it('rejects out-of-range inputs and never moves observed time backward', () => {
    let native = 10;
    const clock = new VirtualClock(() => native);
    native = 20;
    expect(clock.now()).toBe(20);
    native = 18;
    expect(clock.now()).toBe(20);
    clock.sync(0, native, 5);
    expect(clock.now()).toBe(20);
    expect(() => clock.setSpeed(Infinity)).toThrow(RangeError);
    expect(() => clock.step(-1)).toThrow(RangeError);
  });
});
