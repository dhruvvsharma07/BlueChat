export type Kind = "chat" | "sos" | "status" | "alert";
export type MsgStatus = "queued" | "relayed" | "uploaded" | "delivered" | "received" | "failed";

export interface Cert { v: number; uid: string; did: string; name: string; tier: number; sp: string; bp: string; iat: number; exp: number }
export interface Envelope { p: string; s: string; c: string }
export interface Payload { v: 1; id: string; t: Kind; f: string; to: string; ts: number; b: any }
export interface Loc { lat: number; lon: number; acc?: number }

export interface Identity { signSecret: string; signPub: string; boxSecret: string; boxPub: string }
export interface Session {
  token: string; cert: string; uid: string; name: string; tier: number; deviceId: string; serverUrl: string; serverPub: string;
}
export interface PeerInfo { uid: string; name: string; tier: number; signPub: string; boxPub: string; cert: string; seenAt: number }

export interface Msg {
  id: string; kind: Kind; dir: "in" | "out"; from: string; fromName: string; fromTier: number;
  to: string; thread: string; ts: number; text: string; loc?: Loc; detail?: string;
  status: MsgStatus; key?: string; env?: Envelope; failReason?: string;
  /** A photo, as a data:image/jpeg URL we built ourselves after checking it really is a JPEG. */
  image?: string;
}
export interface CarryItem { env: Envelope; kind: Kind; to: string; ts: number; uploaded: boolean; fromMe: boolean }
export interface AuditEntry {
  seq: number; ts: number; dir: "in" | "out"; sender: string; recipient: string; kind: string;
  msg_hash: string; prev_hash: string; entry_hash: string;
}
export interface OfficialAlert {
  id: string; title: string; body: string; area: string; sev: string; ts: number; exp: number;
  official: boolean; from?: string; fromName?: string; signed?: { p: string; s: string };
}
export interface Beacon { id: string; uid: string; name: string; tier: number; loc?: Loc; text: string; bat?: number; ts: number; seenAt: number; detail?: string }
export interface PendingReport { envelope: Envelope; key?: string; reason: string }
export interface Preset { id: string; label: string }

export interface State {
  identity?: Identity;
  session?: Session;
  serverUrl: string;
  presets: Preset[];
  revoked: { uids: string[]; dids: string[]; ts: number };
  peers: Record<string, PeerInfo>;
  messages: Record<string, Msg>;
  carry: Record<string, CarryItem>;
  seen: Record<string, string>;
  seenOrder: string[];
  audit: AuditEntry[];
  auditSynced: number;
  alerts: Record<string, OfficialAlert>;
  beacons: Record<string, Beacon>;
  checkins: Record<string, Beacon>;
  pendingReports: PendingReport[];
  /** Server-signed delivery receipts, kept so they can reach a sender who was out of range when the upload happened. */
  receipts: Record<string, { p: string; s: string }>;
  lastSync?: { at: number; ok: boolean; note: string };
  lastLoc?: Loc & { at: number };
}
