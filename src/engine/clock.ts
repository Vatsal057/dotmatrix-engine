/** Central animation clock. All systems receive the same simulation timestamp. */
export class Clock {
  elapsed = 0;
  speed = 1;
  playing = false;
  private lastNow: number | null = null;

  play(): void {
    this.playing = true;
    this.lastNow = null;
  }
  pause(): void {
    this.playing = false;
    this.lastNow = null;
  }
  seek(t: number): void {
    this.elapsed = Math.max(0, t);
    this.lastNow = null;
  }
  setSpeed(s: number): void {
    this.speed = s;
  }
  /** Advance by wall-clock time; call once per requestAnimationFrame. */
  tick(now: number): number {
    if (!this.playing) {
      this.lastNow = now;
      return this.elapsed;
    }
    if (this.lastNow === null) {
      this.lastNow = now;
      return this.elapsed;
    }
    const dt = Math.min(0.25, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;
    this.elapsed += dt * this.speed;
    return this.elapsed;
  }
  /** Deterministic advance used by tests and offline export. */
  advance(dtSeconds: number): number {
    this.elapsed += Math.max(0, dtSeconds) * this.speed;
    return this.elapsed;
  }
}