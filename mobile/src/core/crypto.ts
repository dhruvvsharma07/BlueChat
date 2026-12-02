/** All the cryptography BlueChat uses. Libraries: tweetnacl (Ed25519, X25519, XSalsa20-Poly1305) and @noble/hashes (SHA-256). */
import nacl from "tweetnacl";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import { b64d, b64e, fromUtf8, utf8 } from "./bytes";
import type { Cert, Envelope, Identity, Payload } from "./types";

export const GENESIS = "0".repeat(64);
export const CERT_GRACE_SECONDS = 86400; // phones that were offline for days may have drifting clocks

export const sha256Hex = (s: string): string => bytesToHex(sha256(utf8(s)));

export function newIdentity(): Identity {
  const sign = nacl.sign.keyPair();
  const box = nacl.box.keyPair();
  return { signSecret: b64e(sign.secretKey), signPub: b64e(sign.publicKey), boxSecret: b64e(box.secretKey), boxPub: b64e(box.publicKey) };
}

export function randomId(prefix = "m"): string {
  return prefix + bytesToHex(nacl.randomBytes(12));
}

export function parseCert(cert: string, serverPub: string, nowSec: number): Cert {
  const parts = cert.split(".");
  if (parts.length !== 2) throw new Error("bad certificate");
  const raw = b64d(parts[0]);
  if (!nacl.sign.detached.verify(raw, b64d(parts[1]), b64d(serverPub))) throw new Error("certificate not signed by server");
  const c = JSON.parse(fromUtf8(raw)) as Cert;
  if (c.exp + CERT_GRACE_SECONDS < nowSec) throw new Error("certificate expired");
  return c;
}

export function signEnvelope(id: Identity, cert: string, payload: Payload): Envelope {
  const p = JSON.stringify(payload);
  const s = b64e(nacl.sign.detached(utf8(p), b64d(id.signSecret)));
  return { p, s, c: cert };
}

/** Checks the certificate, the signature and that the sender matches the certificate. Throws on any problem. */
export function verifyEnvelope(env: Envelope, serverPub: string, nowSec: number): { cert: Cert; payload: Payload } {
  if (!env || typeof env.p !== "string" || typeof env.s !== "string" || typeof env.c !== "string") throw new Error("malformed");
  if (env.p.length > 20000) throw new Error("too large");
  const cert = parseCert(env.c, serverPub, nowSec);
  if (!nacl.sign.detached.verify(utf8(env.p), b64d(env.s), b64d(cert.sp))) throw new Error("bad signature");
  const payload = JSON.parse(env.p) as Payload;
  if (!payload || payload.f !== cert.uid || typeof payload.id !== "string") throw new Error("sender mismatch");
  return { cert, payload };
}

/** Server-signed objects (alerts, receipts, revocation lists): {p, s}. */
export function verifyServerSigned<T>(obj: { p: string; s: string }, serverPub: string): T {
  if (!nacl.sign.detached.verify(utf8(obj.p), b64d(obj.s), b64d(serverPub))) throw new Error("not signed by server");
  return JSON.parse(obj.p) as T;
}

/** Seal bytes: a random one-time key encrypts them, and that key is wrapped for the recipient only.
 *  A reporter can later reveal just this one key, never the long-term keys. */
export function sealBytes(data: Uint8Array, recipientBoxPub: string, id: Identity): { body: any; key: string } {
  const key = nacl.randomBytes(32), nonce = nacl.randomBytes(24), wn = nacl.randomBytes(24);
  const ct = nacl.secretbox(data, nonce, key);
  const wk = nacl.box(key, wn, b64d(recipientBoxPub), b64d(id.boxSecret));
  return { body: { enc: 1, n: b64e(nonce), ct: b64e(ct), wk: b64e(wk), wn: b64e(wn) }, key: b64e(key) };
}

export function unsealBytes(body: any, senderBoxPub: string, id: Identity): { bytes: Uint8Array; key: string } | null {
  try {
    const key = nacl.box.open(b64d(body.wk), b64d(body.wn), b64d(senderBoxPub), b64d(id.boxSecret));
    if (!key) return null;
    const pt = nacl.secretbox.open(b64d(body.ct), b64d(body.n), key);
    return pt ? { bytes: pt, key: b64e(key) } : null;
  } catch {
    return null;
  }
}

export function seal(text: string, recipientBoxPub: string, id: Identity): { body: any; key: string } {
  return sealBytes(utf8(text), recipientBoxPub, id);
}

export function unseal(body: any, senderBoxPub: string, id: Identity): { text: string; key: string } | null {
  const r = unsealBytes(body, senderBoxPub, id);
  return r ? { text: fromUtf8(r.bytes), key: r.key } : null;
}

export function entryHash(prev: string, seq: number, ts: number, dir: string, sender: string, recipient: string, kind: string, msgHash: string): string {
  return sha256Hex(`${prev}|${seq}|${ts}|${dir}|${sender}|${recipient}|${kind}|${msgHash}`);
}
