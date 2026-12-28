// Undo for editors that keep the whole file as one value that is never changed in place, so a step is only a reference.
const MOST = 200;

export class Undo<T> {
  private back: T[] = [];
  private ahead: T[] = [];
  private last: { key: string; at: number } | null = null;

  /** Call it with the state before each edit. Edits with the same `key` right after each other are one step. */
  push(before: T, key = "") {
    const now = Date.now();
    const goesOn = key !== "" && this.last?.key === key && now - this.last.at < 1000;
    this.last = { key, at: now };
    this.ahead = [];
    if (goesOn) return;
    this.back.push(before);
    if (this.back.length > MOST) this.back.shift();
  }
  undo(now: T): T | null {
    return this.step(this.back, this.ahead, now);
  }
  redo(now: T): T | null {
    return this.step(this.ahead, this.back, now);
  }
  private step(from: T[], to: T[], now: T): T | null {
    this.last = null;
    if (!from.length) return null;
    to.push(now);
    return from.pop()!;
  }
  get canUndo() {
    return this.back.length > 0;
  }
  get canRedo() {
    return this.ahead.length > 0;
  }
}
