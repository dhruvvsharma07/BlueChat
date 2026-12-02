/** The radio layer. The mesh logic only talks to this interface, so the same code runs on
 *  - NearbyRadio        real phones (Google Nearby Connections through a Capacitor plugin)
 *  - BroadcastRadio     browser tabs pretending to be phones (for development and demos)
 *  - MemoryHub radios   unit tests */
import { registerPlugin } from "@capacitor/core";

export interface Radio {
  start(localName: string): Promise<void>;
  stop(): Promise<void>;
  /** Send to one connected peer, or to every peer when `to` is omitted. */
  send(data: string, to?: string): Promise<void>;
  peers(): string[];
  onPeerUp(cb: (id: string) => void): void;
  onPeerDown(cb: (id: string) => void): void;
  onData(cb: (from: string, data: string) => void): void;
}

class Hooks {
  up: ((id: string) => void)[] = [];
  down: ((id: string) => void)[] = [];
  data: ((from: string, d: string) => void)[] = [];
}

// ---------------------------------------------------------------- tests
export class MemoryHub {
  radios = new Map<string, MemoryRadio>();
  links = new Set<string>();
  radio(name: string): MemoryRadio { const r = new MemoryRadio(name, this); this.radios.set(name, r); return r; }
  private key(a: string, b: string) { return [a, b].sort().join("|"); }
  linked(a: string, b: string) { return this.links.has(this.key(a, b)); }
  link(a: string, b: string) {
    this.links.add(this.key(a, b));
    this.radios.get(a)?.hooks.up.forEach((f) => f(b));
    this.radios.get(b)?.hooks.up.forEach((f) => f(a));
  }
  unlink(a: string, b: string) {
    this.links.delete(this.key(a, b));
    this.radios.get(a)?.hooks.down.forEach((f) => f(b));
    this.radios.get(b)?.hooks.down.forEach((f) => f(a));
  }
}

export class MemoryRadio implements Radio {
  hooks = new Hooks();
  constructor(public name: string, private hub: MemoryHub) {}
  async start() {}
  async stop() {}
  peers() { return [...this.hub.radios.keys()].filter((n) => n !== this.name && this.hub.linked(this.name, n)); }
  async send(data: string, to?: string) {
    for (const p of this.peers()) {
      if (to && to !== p) continue;
      queueMicrotask(() => this.hub.radios.get(p)?.hooks.data.forEach((f) => f(this.name, data)));
    }
  }
  onPeerUp(cb: (id: string) => void) { this.hooks.up.push(cb); }
  onPeerDown(cb: (id: string) => void) { this.hooks.down.push(cb); }
  onData(cb: (from: string, d: string) => void) { this.hooks.data.push(cb); }
}

// ---------------------------------------------------------------- browser demo
/** Browser tabs act as phones. `hears` limits which labelled tabs this one can "hear",
 *  e.g. alice hears only bob and carol hears only bob, so alice-bob-carol is a two-hop chain. */
export class BroadcastRadio implements Radio {
  private bc: BroadcastChannel | null = null;
  private id = Math.random().toString(36).slice(2, 10);
  private label = "";
  private known = new Map<string, number>();
  private hooks = new Hooks();
  private timers: ReturnType<typeof setInterval>[] = [];
  constructor(private myLabel = "phone", private hears: string[] | null = null, private channel = "bluechat-demo") {}

  private canHear(label: string) { return !this.hears || this.hears.includes(label); }
  private post(m: unknown) { this.bc?.postMessage(m); }

  async start(_localName: string) {
    this.label = this.myLabel;
    this.bc = new BroadcastChannel(this.channel);
    this.bc.onmessage = (ev) => {
      const m = ev.data;
      if (!m || m.id === this.id || !this.canHear(m.label)) return;
      if (m.t === "presence") {
        const isNew = !this.known.has(m.id);
        this.known.set(m.id, Date.now());
        if (isNew) { this.hooks.up.forEach((f) => f(m.id)); if (!m.reply) this.post({ t: "presence", id: this.id, label: this.label, reply: true }); }
      } else if (m.t === "data" && (!m.to || m.to === this.id)) {
        this.known.set(m.id, Date.now());
        this.hooks.data.forEach((f) => f(m.id, m.data));
      }
    };
    this.post({ t: "presence", id: this.id, label: this.label });
    this.timers.push(setInterval(() => this.post({ t: "presence", id: this.id, label: this.label, reply: true }), 2500));
    this.timers.push(setInterval(() => {
      for (const [pid, at] of this.known) if (Date.now() - at > 8000) { this.known.delete(pid); this.hooks.down.forEach((f) => f(pid)); }
    }, 2500));
  }
  async stop() { this.timers.forEach(clearInterval); this.timers = []; this.bc?.close(); this.known.clear(); }
  peers() { return [...this.known.keys()]; }
  async send(data: string, to?: string) { this.post({ t: "data", id: this.id, label: this.label, to, data }); }
  onPeerUp(cb: (id: string) => void) { this.hooks.up.push(cb); }
  onPeerDown(cb: (id: string) => void) { this.hooks.down.push(cb); }
  onData(cb: (from: string, d: string) => void) { this.hooks.data.push(cb); }
}

// ---------------------------------------------------------------- real phones
export interface BlueChatMeshPlugin {
  start(o: { name: string }): Promise<{ started: boolean }>;
  stop(): Promise<void>;
  send(o: { data: string; to?: string }): Promise<void>;
  peers(): Promise<{ peers: string[] }>;
  hasPermissions(): Promise<{ granted: boolean }>;
  ensurePermissions(): Promise<{ granted: boolean }>;
  addListener(ev: "peerUp" | "peerDown", cb: (e: { id: string }) => void): Promise<{ remove: () => void }>;
  addListener(ev: "data", cb: (e: { from: string; data: string }) => void): Promise<{ remove: () => void }>;
}

export const BlueChatMesh = registerPlugin<BlueChatMeshPlugin>("BlueChatMesh");

export class NearbyRadio implements Radio {
  private ids = new Set<string>();
  private hooks = new Hooks();
  async start(localName: string) {
    await BlueChatMesh.addListener("peerUp", (e) => { this.ids.add(e.id); this.hooks.up.forEach((f) => f(e.id)); });
    await BlueChatMesh.addListener("peerDown", (e) => { this.ids.delete(e.id); this.hooks.down.forEach((f) => f(e.id)); });
    await BlueChatMesh.addListener("data", (e) => this.hooks.data.forEach((f) => f(e.from, e.data)));
    const perm = await BlueChatMesh.ensurePermissions();
    if (!perm.granted) throw new Error("Allow Nearby devices and Location so BlueChat can find phones around you");
    await BlueChatMesh.start({ name: localName });
  }
  async stop() { await BlueChatMesh.stop(); this.ids.clear(); }
  peers() { return [...this.ids]; }
  async send(data: string, to?: string) { await BlueChatMesh.send({ data, to }); }
  onPeerUp(cb: (id: string) => void) { this.hooks.up.push(cb); }
  onPeerDown(cb: (id: string) => void) { this.hooks.down.push(cb); }
  onData(cb: (from: string, d: string) => void) { this.hooks.data.push(cb); }
}
