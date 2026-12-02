import { describe, expect, it } from "vitest";
import { MemoryHub } from "../src/core/radio";
import { ROOM } from "../src/core/node";
import { sha256Hex } from "../src/core/crypto";
import { phone, signedReceipt, tick } from "./helpers";

describe("mesh", () => {
  it("delivers a nearby-room message between two phones", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b");
    hub.link("u_a", "u_b"); await tick();
    a.sendChat(ROOM, "hello nearby"); await tick();
    const got = b.messagesIn(ROOM);
    expect(got).toHaveLength(1);
    expect(got[0].text).toBe("hello nearby");
    expect(got[0].fromName).toBe("U_a");
    expect(a.messagesIn(ROOM)[0].status).toBe("relayed");
  });

  it("relays over two hops (a - b - c) and never echoes back", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b"), c = phone(hub, "u_c");
    hub.link("u_a", "u_b"); hub.link("u_b", "u_c"); await tick();
    a.sendSos("Trapped, 2 people", { lat: 11.6, lon: 92.7 }); await tick(); await tick();
    expect(c.state.beacons["u_a"]?.text).toBe("Trapped, 2 people");
    expect(a.sosFeed().filter((m) => m.dir === "in")).toHaveLength(0);
  });

  it("store-and-forward: a message waits on a phone until someone new arrives", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b"), c = phone(hub, "u_c");
    a.sendSos("Need water", null); // nobody around yet
    expect(a.sosFeed()[0].status).toBe("queued");
    hub.link("u_a", "u_b"); await tick(); await tick();
    expect(b.state.beacons["u_a"]).toBeTruthy();
    hub.unlink("u_a", "u_b");
    hub.link("u_b", "u_c"); await tick(); await tick(); // b walks to c, carrying a's SOS
    expect(c.state.beacons["u_a"]?.text).toBe("Need water");
  });

  it("encrypts direct chats so relays cannot read them, and only the recipient can", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b"), c = phone(hub, "u_c");
    hub.link("u_a", "u_b"); hub.link("u_b", "u_c"); await tick(); await tick();
    a.state.peers["u_c"] = c.state.peers["u_c"] ?? { uid: "u_c", name: "C", tier: 1, signPub: c.state.identity!.signPub, boxPub: c.state.identity!.boxPub, cert: "", seenAt: 0 };
    a.sendChat("uid:u_c", "secret plan"); await tick(); await tick();
    const carried = JSON.stringify(Object.values(b.state.carry));
    expect(carried).not.toContain("secret plan");
    expect(c.messagesIn("uid:u_a")[0].text).toBe("secret plan");
    expect(b.messagesIn("uid:u_a")).toHaveLength(0);
  });

  it("drops forged, tampered, revoked and unauthorised messages", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b");
    hub.link("u_a", "u_b"); await tick();
    const good = a.sendChat(ROOM, "original"); await tick();
    expect(b.messagesIn(ROOM)).toHaveLength(1);

    // Tampered text with the old signature.
    const env = a.state.messages[good.id] && JSON.parse(JSON.stringify(Object.values(b.state.messages)[0].env));
    env.p = env.p.replace("original", "edited!!");
    const b2 = phone(new MemoryHub(), "u_x");
    expect(b2.ingest(env, 1, null)).toBeNull();

    // Tier 1 phone cannot raise an alert, even if it signs one itself.
    const sneaky = phone(hub, "u_s", 1);
    expect(() => sneaky.sendAlert("Evacuate now")).toThrow();
    const official = phone(hub, "u_o", 2);
    hub.link("u_o", "u_b"); await tick();
    official.sendAlert("Dam release in 1 hour", "critical"); await tick();
    expect(b.alertsList()[0].body).toBe("Dam release in 1 hour");
    expect(b.alertsList()[0].official).toBe(false); // sent by a responder, not signed by the server itself

    // A revoked sender is ignored.
    b.state.revoked.uids.push("u_a");
    a.sendChat(ROOM, "after revocation"); await tick();
    expect(b.messagesIn(ROOM).map((m) => m.text)).not.toContain("after revocation");
  });

  it("keeps a tamper-evident audit log", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b");
    hub.link("u_a", "u_b"); await tick();
    for (let i = 0; i < 4; i++) a.sendChat(ROOM, "msg " + i);
    await tick();
    expect(a.verifyOwnChain()).toEqual({ ok: true, entries: 4 });
    expect(a.state.audit[0].msg_hash).toHaveLength(64);
    a.state.audit[1].recipient = "someone-else";
    expect(a.verifyOwnChain().ok).toBe(false);
    expect(b.state.audit.every((e) => e.dir === "in")).toBe(true);
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("a delivery receipt still reaches a sender who had walked out of range when the SOS was uploaded", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b");
    const sos = a.sendSos("Trapped near the bridge", null);
    hub.link("u_a", "u_b"); await tick(); await tick();
    expect(b.state.beacons["u_a"]).toBeTruthy();       // b now carries the SOS
    hub.unlink("u_a", "u_b");                          // a goes out of range...
    // ...and later the server confirms delivery to b (b reached the internet). Here the receipt is handed to b directly.
    const gw = hub.radio("u_gw");
    hub.link("u_gw", "u_b"); await tick();
    const rc = signedReceipt(sos.id, "delivered");
    await gw.send(JSON.stringify({ k: "receipt", ttl: 5, ...rc })); await tick();
    expect(b.state.receipts[sos.id]).toBeTruthy();
    expect(a.state.messages[sos.id].status).not.toBe("delivered");   // a still has not heard
    hub.link("u_a", "u_b"); await tick(); await tick();        // a and b meet again
    expect(a.state.messages[sos.id].status).toBe("delivered");  // the receipt was handed over on connect
  });

  it("does not let receipts echo around the mesh forever", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b"), c = phone(hub, "u_c");
    hub.link("u_a", "u_b"); hub.link("u_b", "u_c"); hub.link("u_a", "u_c"); await tick(); await tick();
    const sos = a.sendSos("help", null); await tick(); await tick();
    const gw = hub.radio("u_gw"); hub.link("u_gw", "u_b"); await tick();
    await gw.send(JSON.stringify({ k: "receipt", ttl: 7, ...signedReceipt(sos.id, "delivered") }));
    await tick(); await tick(); await tick();
    expect(a.state.messages[sos.id].status).toBe("delivered");
    expect(Object.keys(c.state.receipts)).toEqual([sos.id]);
  });
});
