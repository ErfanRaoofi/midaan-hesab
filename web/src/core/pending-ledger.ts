/** Ref-counted, scope-bound operations. A completion from an old workspace can never
 * decrement a new workspace's counter, even when both use the same request key. */
export class PendingLedger {
  private scope = 0;
  private entries = new Map<string, number>();
  constructor(private readonly changed: () => void = () => {}) {}
  reset() {
    this.scope++;
    this.entries.clear();
    this.changed();
  }
  begin(key: string) {
    const scope = this.scope;
    this.entries.set(key, (this.entries.get(key) ?? 0) + 1);
    this.changed();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (scope !== this.scope) return;
      const count = this.entries.get(key) ?? 0;
      if (count > 1) this.entries.set(key, count - 1);
      else this.entries.delete(key);
      this.changed();
    };
  }
  count(key?: string) {
    if (key !== undefined) return this.entries.get(key) ?? 0;
    return [...this.entries.values()].reduce((sum, count) => sum + count, 0);
  }
  async run<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const end = this.begin(key);
    try {
      return await operation();
    } finally {
      end();
    }
  }
}
