import nacl from "tweetnacl";
import { b64e, utf8 } from "../src/core/bytes";
import type { MemoryHub } from "../src/core/radio";
import { MemoryKV } from "../src/core/store";
import { MeshNode } from "../src/core/node";
import { newIdentity } from "../src/core/crypto";
import type { Cert, Session } from "../src/core/types";

// A stand-in "server" that signs certificates, so the mesh can be tested without any network.
export const server = nacl.sign.keyPair();
export const serverPub = b64e(server.publicKey);

export function makeCert(uid: string, name: string, tier: number, id = newIdentity(), exp = Math.floor(Date.now() / 1000) + 86400 * 30) {
  const c: Cert = { v: 1, uid, did: "d_" + uid, name, tier, sp: id.signPub, bp: id.boxPub, iat: 0, exp };
  const raw = utf8(JSON.stringify(c));
  return { id, cert: b64e(raw) + "." + b64e(nacl.sign.detached(raw, server.secretKey)) };
}

export function phone(hub: MemoryHub, uid: string, tier = 1, offline = true) {
  const { id, cert } = makeCert(uid, uid[0].toUpperCase() + uid.slice(1), tier);
  const radio = hub.radio(uid);
  const node = new MeshNode({
    radio, kv: new MemoryKV(), defaultServerUrl: "http://nowhere.invalid",
    fetchImpl: (async () => { throw new Error("offline"); }) as any,
  });
  const session: Session = { token: "t", cert, uid, name: node.state.session?.name ?? uid, tier, deviceId: "d_" + uid, serverUrl: "http://nowhere.invalid", serverPub };
  session.name = uid[0].toUpperCase() + uid.slice(1);
  node.state.identity = id;
  node.state.session = session;
  return node;
}
export const tick = () => new Promise((r) => setTimeout(r, 15));


/** A delivery receipt exactly as the real server signs it. */
export function signedReceipt(id: string, st: string) {
  const p = JSON.stringify({ id, st, ts: Math.floor(Date.now() / 1000) });
  return { p, s: b64e(nacl.sign.detached(utf8(p), server.secretKey)) };
}
