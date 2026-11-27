/**
 * Snapshot undo/redo over immutable state. Edits that share a coalesce key and
 * arrive within `windowMs` of each other (a slider drag, a nudge burst) merge
 * into one undo step.
 */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  private lastKey: string | undefined;
  private lastTime = 0;

  constructor(public present: T, private limit = 200, private windowMs = 800) {}

  push(next: T, coalesceKey?: string, now = Date.now()): void {
    if (Object.is(next, this.present)) return;
    const merge = coalesceKey !== undefined && coalesceKey === this.lastKey && now - this.lastTime < this.windowMs;
    if (!merge) {
      this.past.push(this.present);
      if (this.past.length > this.limit) this.past.shift();
    }
    this.present = next;
    this.future = [];
    this.lastKey = coalesceKey;
    this.lastTime = now;
  }

  /** Ends the current coalescing run so the next edit starts a new undo step. */
  seal(): void {
    this.lastKey = undefined;
  }

  undo(): boolean {
    const prev = this.past.pop();
    if (prev === undefined) return false;
    this.future.push(this.present);
    this.present = prev;
    this.seal();
    return true;
  }

  redo(): boolean {
    const next = this.future.pop();
    if (next === undefined) return false;
    this.past.push(this.present);
    this.present = next;
    this.seal();
    return true;
  }

  reset(state: T): void {
    this.past = [];
    this.future = [];
    this.present = state;
    this.seal();
  }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
}
