export interface KV {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export class MemoryKV implements KV {
  private m = new Map<string, string>();
  get(k: string) { return this.m.get(k) ?? null; }
  set(k: string, v: string) { this.m.set(k, v); }
  remove(k: string) { this.m.delete(k); }
}

/** localStorage with a prefix, so several simulated phones can share one browser (?dev=alice). */
export class LocalKV implements KV {
  constructor(private prefix: string) {}
  get(k: string) { try { return localStorage.getItem(this.prefix + k); } catch { return null; } }
  set(k: string, v: string) { try { localStorage.setItem(this.prefix + k, v); } catch { /* storage full */ } }
  remove(k: string) { try { localStorage.removeItem(this.prefix + k); } catch { /* ignore */ } }
}
