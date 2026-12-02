export const DEFAULT_STEP_MS = 1000 / 60;
export const MAX_SPEED = 4;

export function isSpeed(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_SPEED;
}

export class VirtualClock {
  private nativeAtSync: number;
  private virtualAtSync: number;
  private last: number;
  private rate = 1;

  constructor(private readonly nativeNow: () => number, initial?: { speed: number; native: number; virtual: number }) {
    const sample = nativeNow();
    this.nativeAtSync = sample;
    this.virtualAtSync = this.last = initial
      ? Math.max(0, initial.virtual + (sample - initial.native) * initial.speed)
      : sample;
    this.rate = initial?.speed ?? 1;
  }

  get speed(): number {
    return this.rate;
  }

  /** Translate a native timestamp without changing the monotonic reading. */
  at(nativeTime: number): number {
    return this.virtualAtSync + (nativeTime - this.nativeAtSync) * this.rate;
  }

  now(): number {
    this.last = Math.max(this.last, this.at(this.nativeNow()));
    return this.last;
  }

  setSpeed(speed: number): void {
    if (!isSpeed(speed)) throw new RangeError('Tempo speed must be between 0 and 4');
    if (speed === this.rate) return;
    const sample = this.nativeNow();
    this.virtualAtSync = this.last = Math.max(this.last, this.at(sample));
    this.nativeAtSync = sample;
    this.rate = speed;
  }

  step(ms = DEFAULT_STEP_MS): number {
    if (!Number.isFinite(ms) || ms <= 0) throw new RangeError('A step must be finite and positive');
    if (this.rate !== 0) return this.now();
    this.last = this.virtualAtSync += ms;
    return this.last;
  }

  /** Align realms to an epoch sample while keeping already-observed time monotonic. */
  sync(speed: number, nativeAtSync: number, virtualAtSync: number): void {
    if (!isSpeed(speed) || !Number.isFinite(nativeAtSync) || !Number.isFinite(virtualAtSync)) {
      throw new RangeError('Invalid Tempo clock sample');
    }
    const sample = this.nativeNow();
    this.virtualAtSync = this.last = Math.max(this.now(), virtualAtSync + (sample - nativeAtSync) * speed);
    this.nativeAtSync = sample;
    this.rate = speed;
  }
}
