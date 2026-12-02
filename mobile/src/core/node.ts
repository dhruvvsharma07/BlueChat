/** The BlueChat brain: signing, verifying, relaying, store-and-forward, audit log and gateway sync.
 *  It has no UI and no platform code, so it is tested headless with simulated radios. */
import { Api, ApiError, sessionFrom } from "./api";
import { b64d, b64e } from "./bytes";
import {
  GENESIS, entryHash, newIdentity, parseCert, randomId, seal, sealBytes, sha256Hex, signEnvelope, unseal, unsealBytes,
  verifyEnvelope, verifyServerSigned,
} from "./crypto";
import { MAX_IMAGE_BYTES, dataUrlToBytes, isJpeg, jpegToDataUrl } from "./image";
import type { KV } from "./store";
import type { Radio } from "./radio";
import type {
  Beacon, Cert, Envelope, Identity, Kind, Loc, Msg, MsgStatus, OfficialAlert, PeerInfo, State,
} from "./types";

export const ROOM = "room:community";
export const DEFAULT_TTL = 7;
const CARRY_MAX = 200;
const CARRY_TTL_SEC = 3 * 86400;
const PUSH_ON_CONNECT = 40;
const RANK: Record<MsgStatus, number> = { failed: -1, queued: 0, relayed: 1, uploaded: 2, delivered: 3, received: 3 };

export interface NodeOptions {
  radio: Radio;
  kv: KV;
  defaultServerUrl: string;
  now?: () => number;
  fetchImpl?: typeof fetch;
  autoSyncMs?: number;
}

export const emptyState = (serverUrl: string): State => ({
  serverUrl, presets: [], revoked: { uids: [], dids: [], ts: 0 }, peers: {}, messages: {}, carry: {}, seen: {},
  seenOrder: [], audit: [], auditSynced: 0, alerts: {}, beacons: {}, checkins: {}, pendingReports: [], receipts: {},
});

export class MeshNode {
  state: State;
  version = 0;
  radioError = "";
  online = false;
  private running: Promise<{ ok: boolean; note: string }> | null = null;
  private again = false;
  private listeners = new Set<() => void>();
  private peerMap = new Map<string, string>(); // radio peer id -> uid
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private lastRenew = 0;
  private soonTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private opts: NodeOptions) {
    let saved: Partial<State> = {};
    try { saved = JSON.parse(opts.kv.get("state") || "{}"); } catch { /* start fresh */ }
    this.state = { ...emptyState(opts.defaultServerUrl), ...saved };
    opts.radio.onPeerUp((id) => this.onPeerUp(id));
    opts.radio.onPeerDown((id) => this.onPeerDown(id));
    opts.radio.onData((from, raw) => this.onData(from, raw));
  }

  // ------------------------------------------------------------ plumbing
  nowSec() { return Math.floor((this.opts.now?.() ?? Date.now()) / 1000); }
  subscribe(cb: () => void) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private setOnline(v: boolean) { if (this.online !== v) { this.online = v; this.emit(); } }
  private emit() { this.version++; this.listeners.forEach((f) => f()); }
  private save() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), 150);
  }
  flush() {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    this.opts.kv.set("state", JSON.stringify(this.state));
  }
  private changed() { this.save(); this.emit(); }

  get session() { return this.state.session; }
  get identity(): Identity | undefined { return this.state.identity; }
  api(serverUrl?: string) {
    return new Api(serverUrl ?? this.state.session?.serverUrl ?? this.state.serverUrl, this.state.session?.token, this.opts.fetchImpl);
  }

  // ------------------------------------------------------------ sign-in
  async requestOtp(serverUrl: string, phone: string) {
    this.state.serverUrl = serverUrl;
    this.save();
    return this.api(serverUrl).requestOtp(phone);
  }

  async verifyOtp(serverUrl: string, phone: string, code: string, name: string, deviceLabel = "") {
    const id = (this.state.identity ??= newIdentity());
    const api = this.api(serverUrl);
    const info = await api.info().catch(() => null);
    const res = await api.verifyOtp({ phone, code, name, sign_pub: id.signPub, box_pub: id.boxPub, device_label: deviceLabel });
    this.state.session = sessionFrom(res, serverUrl);
    this.state.serverUrl = serverUrl;
    if (info) this.state.presets = info.presets;
    this.changed();
    await this.start();
  }

  async start() {
    if (!this.state.session) return;
    this.radioError = "";
    try { await this.opts.radio.start(this.state.session.uid); }
    catch (e: any) { this.radioError = e?.message || "Could not start the radio"; }
    if (!this.syncTimer) this.syncTimer = setInterval(() => void this.syncNow(true), this.opts.autoSyncMs ?? 10000);
    this.emit();
    void this.syncNow(true);
  }

  async stop() {
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = null;
    await this.opts.radio.stop();
  }

  /** Panic wipe: removes keys, messages and the log from this phone. */
  async eraseEverything() {
    await this.stop().catch(() => {});
    this.opts.kv.remove("state");
    this.state = emptyState(this.state.serverUrl);
    this.peerMap.clear();
    this.emit();
  }

  // ------------------------------------------------------------ peers
  nearby(): PeerInfo[] {
    const out: PeerInfo[] = [];
    for (const uid of new Set(this.peerMap.values())) {
      const p = this.state.peers[uid];
      if (p) out.push(p);
    }
    return out;
  }
  connectedCount() { return this.opts.radio.peers().length; }
  isNearby(uid: string) { return [...this.peerMap.values()].includes(uid); }

  private sendRaw(to: string, pkt: unknown) {
    this.opts.radio.send(JSON.stringify(pkt), to).catch(() => {});
  }
  private broadcast(pkt: unknown, except?: string | null): number {
    let n = 0;
    for (const p of this.opts.radio.peers()) {
      if (p === except) continue;
      this.sendRaw(p, pkt);
      n++;
    }
    return n;
  }

  private onPeerUp(id: string) {
    if (this.state.session) this.sendRaw(id, { k: "hello", cert: this.state.session.cert });
    this.emit();
  }
  private onPeerDown(id: string) { this.peerMap.delete(id); this.emit(); }

  private onData(from: string, raw: string) {
    if (!this.state.session) return;
    let pkt: any;
    try { pkt = JSON.parse(raw); } catch { return; }
    if (!pkt || typeof pkt !== "object") return;
    switch (pkt.k) {
      case "hello": return this.onHello(from, pkt.cert);
      case "msg": { this.ingest(pkt.e, Number(pkt.ttl) || 1, from); return; }
      case "official": return this.onOfficial(pkt, from);
      case "receipt": return this.onReceipt(pkt, from);
    }
  }

  private onHello(from: string, certStr: string) {
    const s = this.state.session!;
    let cert: Cert;
    try { cert = parseCert(certStr, s.serverPub, this.nowSec()); } catch { return; }
    if (this.isRevoked(cert)) return;
    this.rememberPeer(cert, certStr);
    this.peerMap.set(from, cert.uid);
    this.pushInventory(from);
    this.changed();
  }

  private rememberPeer(cert: Cert, certStr?: string) {
    const prev = this.state.peers[cert.uid];
    this.state.peers[cert.uid] = {
      uid: cert.uid, name: cert.name, tier: cert.tier, signPub: cert.sp, boxPub: cert.bp,
      cert: certStr ?? prev?.cert ?? "", seenAt: this.nowSec(),
    };
  }

  /** Upload soon (not on the 10 s timer): used the moment this phone learns of something urgent while it has internet. */
  private syncSoon() {
    if (this.soonTimer) return;
    this.soonTimer = setTimeout(() => { this.soonTimer = null; void this.syncNow(true); }, 250);
  }

  /** Call when the operating system says connectivity changed (the browser's "online" event). */
  onNetworkChange() { void this.syncNow(true); }

  private keepReceipt(id: string, rc: { p: string; s: string }) {
    const r = this.state.receipts;
    r[id] = rc;
    const ids = Object.keys(r);
    if (ids.length > 100) delete r[ids[0]];
  }

  /** Someone new came into range: hand over everything we are carrying for others (SOS first). */
  private pushInventory(to: string) {
    const now = this.nowSec();
    const items = Object.values(this.state.carry).filter((c) => now - c.ts < CARRY_TTL_SEC);
    items.sort((a, b) => (a.kind === "sos" ? 0 : 1) - (b.kind === "sos" ? 0 : 1) || b.ts - a.ts);
    for (const c of items.slice(0, PUSH_ON_CONNECT)) this.sendRaw(to, { k: "msg", ttl: 5, e: c.env });
    for (const a of Object.values(this.state.alerts)) {
      if (a.signed && a.exp > now) this.sendRaw(to, { k: "official", ttl: 5, ...a.signed });
    }
    // Delivery receipts too, so a sender who was out of range at upload time still learns the outcome.
    for (const rc of Object.values(this.state.receipts).slice(-PUSH_ON_CONNECT)) this.sendRaw(to, { k: "receipt", ttl: 5, ...rc });
  }

  isRevoked(cert: Cert) {
    const r = this.state.revoked;
    return r.uids.includes(cert.uid) || r.dids.includes(cert.did);
  }

  // ------------------------------------------------------------ receiving
  private markSeen(id: string, hash: string) {
    const s = this.state;
    s.seen[id] = hash;
    s.seenOrder.push(id);
    if (s.seenOrder.length > 3000) for (const old of s.seenOrder.splice(0, 500)) delete s.seen[old];
  }

  /** Returns the stored message when it is addressed to this phone (or is a broadcast), else null. */
  ingest(env: Envelope, ttl: number, from: string | null, via: "mesh" | "server" = "mesh"): Msg | null {
    const s = this.state;
    if (!s.session || !env || typeof env.p !== "string") return null;
    let id: unknown;
    try { id = JSON.parse(env.p).id; } catch { return null; }
    if (typeof id !== "string") return null;
    const hash = sha256Hex(env.p);
    if (s.seen[id] === hash) return null;
    let verified;
    try { verified = verifyEnvelope(env, s.session.serverPub, this.nowSec()); } catch { return null; }
    const { cert, payload } = verified;
    if (this.isRevoked(cert)) return null;
    if (!["chat", "sos", "status", "alert"].includes(payload.t)) return null;
    if (payload.t === "alert" && cert.tier < 2) return null; // only verified officials may raise alerts
    this.markSeen(id, hash);
    this.rememberPeer(cert);

    const me = s.session.uid, to = String(payload.to);
    const forMe = to === `uid:${me}`;
    let stored: Msg | null = null;
    if (cert.uid !== me && (forMe || to === ROOM || payload.t !== "chat")) stored = this.storeIncoming(env, cert, payload, forMe);

    if (via === "mesh") {
      const carry = payload.t !== "chat" || /^(tel|preset):/.test(to) || (to.startsWith("uid:") && !forMe);
      if (carry && !forMe) { this.carryAdd(env, payload.t, to, payload.ts, cert.uid === me); if (this.online) this.syncSoon(); }
      if (ttl > 1 && !forMe) this.broadcast({ k: "msg", ttl: ttl - 1, e: env }, from);
    }
    this.changed();
    return stored;
  }

  private storeIncoming(env: Envelope, cert: Cert, payload: any, forMe: boolean): Msg {
    const s = this.state;
    const b = payload.b;
    let text = "", key: string | undefined, loc: Loc | undefined, detail: string | undefined, image: string | undefined;
    if (payload.t === "chat") {
      if (b && typeof b === "object" && b.k === "img") {
        // A photo. The data URL is built here from verified JPEG bytes, never taken from the sender as-is.
        let bytes: Uint8Array | null = null;
        if (b.enc) { const u = unsealBytes(b, cert.bp, s.identity!); if (u) { bytes = u.bytes; key = u.key; } }
        else if (typeof b.img === "string") { try { bytes = b64d(b.img); } catch { bytes = null; } }
        if (bytes && bytes.length <= MAX_IMAGE_BYTES * 1.25) image = jpegToDataUrl(bytes) ?? undefined;
        text = image ? "Photo" : "This photo could not be opened.";
      } else if (b && typeof b === "object" && b.enc) {
        const u = unseal(b, cert.bp, s.identity!);
        text = u ? u.text : "This message could not be opened.";
        key = u?.key;
      } else text = String(b ?? "");
    } else if (b && typeof b === "object") {
      text = String(b.text ?? b.note ?? "");
      loc = b.loc && typeof b.loc.lat === "number" ? { lat: b.loc.lat, lon: b.loc.lon, acc: b.loc.acc } : undefined;
      detail = b.s ?? b.sev;
    }
    const thread = payload.t === "sos" || payload.t === "status" ? "sos" : payload.t === "alert" ? "alerts" : forMe ? `uid:${cert.uid}` : ROOM;
    const msg: Msg = {
      id: payload.id, kind: payload.t, dir: "in", from: cert.uid, fromName: cert.name, fromTier: cert.tier, to: String(payload.to),
      thread, ts: payload.ts, text, loc, detail, status: "received", key, env, image,
    };
    s.messages[msg.id] = msg;
    if (image) this.pruneImages();
    const beacon: Beacon = { id: msg.id, uid: cert.uid, name: cert.name, tier: cert.tier, loc, text, bat: typeof b?.bat === "number" ? b.bat : undefined, ts: payload.ts, seenAt: this.nowSec(), detail };
    if (payload.t === "sos") s.beacons[cert.uid] = beacon;
    if (payload.t === "status") s.checkins[cert.uid] = beacon;
    if (payload.t === "alert") {
      s.alerts[msg.id] = { id: msg.id, title: `Alert from ${cert.name}`, body: text, area: "", sev: String(detail || "warning"), ts: payload.ts, exp: payload.ts + 86400, official: false, from: cert.uid, fromName: cert.name };
    }
    this.audit("in", cert.uid, String(payload.to), payload.t, env);
    return msg;
  }

  private carryAdd(env: Envelope, kind: Kind, to: string, ts: number, fromMe: boolean) {
    const s = this.state;
    const id = JSON.parse(env.p).id as string;
    if (s.carry[id]) return;
    s.carry[id] = { env, kind, to, ts, uploaded: false, fromMe };
    // Photos are big. Keep only the newest 10 in the carry queue so phone storage is never exhausted.
    const big = Object.keys(s.carry).filter((k) => s.carry[k].env.p.length > 8000).sort((a, b) => s.carry[a].ts - s.carry[b].ts);
    while (big.length > 10) delete s.carry[big.shift()!];
    const ids = Object.keys(s.carry);
    if (ids.length > CARRY_MAX) {
      const victim = ids.sort((a, b) => Number(s.carry[b].uploaded) - Number(s.carry[a].uploaded) || s.carry[a].ts - s.carry[b].ts)[0];
      delete s.carry[victim];
    }
  }

  private onOfficial(pkt: any, from: string) {
    const s = this.state.session!;
    try {
      const a = verifyServerSigned<{ id: string; title: string; body: string; area: string; sev: string; ts: number; exp: number }>(pkt, s.serverPub);
      if (a.exp < this.nowSec() || this.state.alerts[a.id]) return;
      this.state.alerts[a.id] = { ...a, official: true, signed: { p: pkt.p, s: pkt.s } };
      if ((Number(pkt.ttl) || 0) > 1) this.broadcast({ k: "official", ttl: Number(pkt.ttl) - 1, p: pkt.p, s: pkt.s }, from);
      this.changed();
    } catch { /* not signed by our server: ignore */ }
  }

  private onReceipt(pkt: any, from: string) {
    const s = this.state.session!;
    try {
      const r = verifyServerSigned<{ id: string; st: MsgStatus }>(pkt, s.serverPub);
      if (this.state.receipts[r.id]) return; // already handled and passed on: stops receipts echoing around the mesh
      this.keepReceipt(r.id, { p: pkt.p, s: pkt.s });
      if (this.upgrade(r.id, r.st)) this.changed(); else this.save();
      if ((Number(pkt.ttl) || 0) > 1) this.broadcast({ k: "receipt", ttl: Number(pkt.ttl) - 1, p: pkt.p, s: pkt.s }, from);
    } catch { /* ignore */ }
  }

  private upgrade(id: string, st: MsgStatus): boolean {
    const m = this.state.messages[id];
    if (!m || m.dir !== "out" || RANK[st] === undefined || RANK[st] <= RANK[m.status]) return false;
    m.status = st;
    return true;
  }

  // ------------------------------------------------------------ audit log
  private audit(dir: "in" | "out", sender: string, recipient: string, kind: string, env: Envelope) {
    const a = this.state.audit;
    const last = a[a.length - 1];
    const seq = (last?.seq ?? 0) + 1, prev = last?.entry_hash ?? GENESIS, ts = this.nowSec(), mh = sha256Hex(env.p);
    a.push({ seq, ts, dir, sender, recipient, kind, msg_hash: mh, prev_hash: prev, entry_hash: entryHash(prev, seq, ts, dir, sender, recipient, kind, mh) });
    if (a.length > 2500) a.splice(0, a.length - 2000); // only already-synced entries are ever dropped in practice
  }

  verifyOwnChain(): { ok: boolean; entries: number } {
    let prev = this.state.audit[0]?.prev_hash ?? GENESIS;
    for (const e of this.state.audit) {
      if (e.prev_hash !== prev || e.entry_hash !== entryHash(e.prev_hash, e.seq, e.ts, e.dir, e.sender, e.recipient, e.kind, e.msg_hash)) return { ok: false, entries: this.state.audit.length };
      prev = e.entry_hash;
    }
    return { ok: true, entries: this.state.audit.length };
  }

  // ------------------------------------------------------------ sending
  private emitMessage(kind: Kind, to: string, body: any, show: { text: string; loc?: Loc; detail?: string; image?: string }): Msg {
    const s = this.state, sess = s.session!;
    const payload = { v: 1 as const, id: randomId(), t: kind, f: sess.uid, to, ts: this.nowSec(), b: body };
    const env = signEnvelope(s.identity!, sess.cert, payload);
    this.markSeen(payload.id, sha256Hex(env.p));
    const thread = kind === "sos" || kind === "status" ? "sos" : kind === "alert" ? "alerts" : to;
    const msg: Msg = { id: payload.id, kind, dir: "out", from: sess.uid, fromName: sess.name, fromTier: sess.tier, to, thread, ts: payload.ts, status: "queued", ...show };
    s.messages[msg.id] = msg;
    const carry = kind !== "chat" || /^(tel|preset|uid):/.test(to);
    if (carry) this.carryAdd(env, kind, to, payload.ts, true);
    this.audit("out", sess.uid, to, kind, env);
    if (show.image) this.pruneImages();
    if (this.broadcast({ k: "msg", ttl: DEFAULT_TTL, e: env }) > 0) msg.status = "relayed";
    this.changed();
    void this.syncNow(true);
    return msg;
  }

  sendChat(to: string, text: string): Msg {
    const clean = text.trim().slice(0, 1000);
    if (!clean) throw new Error("Write a message first");
    if (to.startsWith("uid:")) {
      const peer = this.state.peers[to.slice(4)];
      if (!peer) throw new Error("You have not met this person yet. Messages to a person need their key, which you get when they are nearby.");
      const { body } = seal(clean, peer.boxPub, this.state.identity!);
      return this.emitMessage("chat", to, body, { text: clean });
    }
    return this.emitMessage("chat", to, clean, { text: clean });
  }

  /** Photos go to nearby people, the nearby room, or an emergency contact. Direct photos are sealed like chats. */
  sendImage(to: string, dataUrl: string): Msg {
    if (to.startsWith("tel:")) throw new Error("Photos can go to people nearby or to emergency contacts, not to phone numbers.");
    const bytes = dataUrlToBytes(dataUrl);
    if (!isJpeg(bytes)) throw new Error("That is not a photo BlueChat can send.");
    if (bytes.length > MAX_IMAGE_BYTES) throw new Error("This photo is too large to send over the mesh.");
    let body: any;
    if (to.startsWith("uid:")) {
      const peer = this.state.peers[to.slice(4)];
      if (!peer) throw new Error("You have not met this person yet. Messages to a person need their key, which you get when they are nearby.");
      body = { k: "img", ...sealBytes(bytes, peer.boxPub, this.state.identity!).body };
    } else body = { k: "img", img: b64e(bytes) };
    return this.emitMessage("chat", to, body, { text: "Photo", image: dataUrl });
  }

  /** Keep the newest 30 photos; older ones are dropped to save phone storage. */
  private pruneImages() {
    const withImg = Object.values(this.state.messages).filter((m) => m.image).sort((a, b) => a.ts - b.ts);
    while (withImg.length > 30) {
      const m = withImg.shift()!;
      m.image = undefined; m.env = undefined; m.text = "Photo removed to save space";
    }
  }

  sendSos(text: string, loc: Loc | null, battery?: number, cc: string[] = []): Msg {
    const body = { text: text.trim().slice(0, 300) || "I need help", loc: loc ?? undefined, bat: battery, cc: cc.filter((c) => c.startsWith("tel:")) };
    return this.emitMessage("sos", "preset:ndrf", body, { text: body.text, loc: loc ?? undefined });
  }

  sendStatus(status: "safe" | "injured" | "need_help", note: string, loc: Loc | null): Msg {
    const body = { s: status, note: note.trim().slice(0, 200), loc: loc ?? undefined };
    return this.emitMessage("status", ROOM, body, { text: body.note, loc: loc ?? undefined, detail: status });
  }

  sendAlert(text: string, severity: "info" | "warning" | "critical" = "warning"): Msg {
    if (!this.state.session || this.state.session.tier < 2) throw new Error("Only verified officials can send alerts");
    return this.emitMessage("alert", ROOM, { text: text.trim().slice(0, 400), sev: severity }, { text: text.trim(), detail: severity });
  }

  setLocation(loc: Loc) { this.state.lastLoc = { ...loc, at: this.nowSec() }; this.save(); }

  reportMessage(id: string, reason: string, revealText: boolean) {
    const m = this.state.messages[id];
    if (!m || m.dir !== "in" || !m.env) throw new Error("Only messages you received can be reported");
    this.state.pendingReports.push({ envelope: m.env, key: revealText ? m.key : undefined, reason: reason.slice(0, 200) });
    this.changed();
    void this.syncNow(true);
  }

  // ------------------------------------------------------------ gateway sync
  /** Any phone with even a weak connection acts as a gateway for everything it carries. */
  get syncing() { return this.running !== null; }

  /** If a sync is already running, one more pass is queued so nothing added meanwhile is left behind. */
  syncNow(auto = false): Promise<{ ok: boolean; note: string }> {
    if (!this.state.session) return Promise.resolve({ ok: false, note: "Sign in first" });
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      let res = { ok: false, note: "" };
      do { this.again = false; res = await this.syncOnce(auto); } while (this.again);
      return res;
    })().finally(() => { this.running = null; this.emit(); });
    this.emit();
    return this.running;
  }

  private async syncOnce(auto: boolean): Promise<{ ok: boolean; note: string }> {
    const s = this.state;
    if (!s.session) return { ok: false, note: "Sign in first" };
    const api = this.api();
    const done = (ok: boolean, note: string) => { s.lastSync = { at: this.nowSec(), ok, note }; this.changed(); return { ok, note }; };
    try {
      try { await api.ping(); this.setOnline(true); } catch { this.setOnline(false); if (!auto) return done(false, "No internet right now. Messages stay on this phone until a connection appears."); return { ok: false, note: "offline" }; }

      if (this.nowSec() - this.lastRenew > 600) {
        try {
          const r = await api.renew();
          s.session = sessionFrom(r, s.session.serverUrl);
          this.lastRenew = this.nowSec();
        } catch (e) { if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return done(false, e.message); }
      }
      const api2 = this.api();
      try { s.revoked = verifyServerSigned(await api2.revocations(), s.session.serverPub); } catch { /* keep the cached list */ }
      try {
        for (const signed of (await api2.alerts()).alerts) {
          const a = verifyServerSigned<{ id: string; title: string; body: string; area: string; sev: string; ts: number; exp: number }>(signed, s.session.serverPub);
          if (!s.alerts[a.id]) { s.alerts[a.id] = { ...a, official: true, signed }; this.broadcast({ k: "official", ttl: 5, ...signed }); }
        }
      } catch { /* alerts are best effort */ }

      const pending = Object.values(s.carry).filter((c) => !c.uploaded && (c.kind !== "chat" || /^(tel|preset|uid):/.test(c.to))).slice(0, 50);
      if (pending.length) {
        const { results } = await api2.upload(pending.map((c) => c.env));
        pending.forEach((item, i) => {
          const r = results[i], id = JSON.parse(item.env.p).id as string;
          item.uploaded = true;
          if (!r || r.status === "rejected") { const m = s.messages[id]; if (m && m.dir === "out") { m.status = "failed"; m.failReason = r?.reason; } return; }
          let st: MsgStatus = r.status === "delivered" ? "delivered" : "uploaded";
          if (r.receipt) {
            try { st = verifyServerSigned<{ st: MsgStatus }>(r.receipt, s.session!.serverPub).st; } catch { /* use server status */ }
            this.keepReceipt(id, r.receipt);
            this.broadcast({ k: "receipt", ttl: 5, p: r.receipt.p, s: r.receipt.s });
          }
          this.upgrade(id, st);
        });
      }

      const entries = s.audit.filter((e) => e.seq > s.auditSynced);
      if (entries.length) { const r = await api2.uploadAudit(entries); s.auditSynced = Math.max(s.auditSynced, r.last_seq); }

      for (const env of (await api2.inbox()).items) this.ingest(env, 0, null, "server");

      const remaining = [];
      for (const r of s.pendingReports) {
        try { await api2.report({ envelope: r.envelope, key: r.key, reason: r.reason }); }
        catch (e) { if (!(e instanceof ApiError && e.status === 400)) remaining.push(r); }
      }
      s.pendingReports = remaining;
      return done(true, "Synced");
    } catch (e: any) {
      return done(false, e instanceof ApiError ? e.message : "Sync failed");
    }
  }

  // ------------------------------------------------------------ views for the UI
  threads(): { id: string; title: string; last: Msg; unread: number }[] {
    const by = new Map<string, Msg[]>();
    for (const m of Object.values(this.state.messages)) {
      if (m.kind !== "chat") continue;
      (by.get(m.thread) ?? by.set(m.thread, []).get(m.thread)!).push(m);
    }
    return [...by.entries()].map(([id, ms]) => {
      ms.sort((a, b) => a.ts - b.ts);
      const last = ms[ms.length - 1];
      return { id, title: this.threadTitle(id), last, unread: 0 };
    }).sort((a, b) => b.last.ts - a.last.ts);
  }

  threadTitle(id: string): string {
    if (id === ROOM) return "Nearby room";
    if (id.startsWith("uid:")) return this.state.peers[id.slice(4)]?.name ?? "Unknown person";
    if (id.startsWith("preset:")) return this.state.presets.find((p) => p.id === id.slice(7))?.label ?? id.slice(7);
    if (id.startsWith("tel:")) return id.slice(4);
    return id;
  }

  messagesIn(thread: string): Msg[] {
    return Object.values(this.state.messages).filter((m) => m.thread === thread && m.kind === "chat").sort((a, b) => a.ts - b.ts);
  }
  sosFeed(): Msg[] {
    return Object.values(this.state.messages).filter((m) => m.thread === "sos").sort((a, b) => b.ts - a.ts);
  }
  alertsList(): OfficialAlert[] {
    const now = this.nowSec();
    return Object.values(this.state.alerts).filter((a) => a.exp > now).sort((a, b) => b.ts - a.ts);
  }
}
