// Runs the real phone code against a real server: SERVER_URL=http://127.0.0.1:8123 npm test
import { describe, expect, it } from "vitest";
import { MemoryHub } from "../src/core/radio";
import { MemoryKV } from "../src/core/store";
import { MeshNode, ROOM } from "../src/core/node";
import { jpegToDataUrl } from "../src/core/image";

const URL = process.env.SERVER_URL;
const CODE = process.env.OTP_CODE || "123456";
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await tick(25);
  expect(cond()).toBe(true);
}

async function adminToken() {
  const r = await fetch(URL + "/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: process.env.ADMIN_PASSWORD || "bluechat-demo" }) });
  return (await r.json()).token as string;
}
async function admin(path: string, token: string, body?: unknown) {
  const r = await fetch(URL + path, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}

async function makePhone(hub: MemoryHub, name: string, phone: string) {
  const node = new MeshNode({ radio: hub.radio(name), kv: new MemoryKV(), defaultServerUrl: URL!, autoSyncMs: 3_600_000 });
  await node.requestOtp(URL!, phone);
  await node.verifyOtp(URL!, phone, CODE, name, name + "'s phone");
  return node;
}

describe.skipIf(!URL)("phone code against the real server", () => {
  it("SOS travels phone to phone, a gateway uploads it, the sender gets a receipt", async () => {
    const hub = new MemoryHub();
    const suffix = String(Date.now()).slice(-6);
    const a = await makePhone(hub, "Anita", "98" + suffix + "01");
    const b = await makePhone(hub, "Bhanu", "98" + suffix + "02");
    const c = await makePhone(hub, "Chitra", "98" + suffix + "03");
    // Anita is trapped (no internet); Bhanu is in range of her; Chitra later walks out to where there is signal.
    a.api = () => ({ ping: async () => { throw new Error("offline"); } }) as any;
    b.api = () => ({ ping: async () => { throw new Error("offline"); } }) as any;
    hub.link("Anita", "Bhanu"); await tick();
    const sos = a.sendSos("Landslide, leg injured", { lat: 30.73, lon: 79.07 }, 38, ["tel:+919999911111"]);
    await tick(); await tick();
    expect(b.state.beacons[a.session!.uid]?.text).toBe("Landslide, leg injured");
    hub.unlink("Anita", "Bhanu");
    hub.link("Bhanu", "Chitra"); await tick(); await tick();
    expect(c.state.beacons[a.session!.uid]).toBeTruthy();
    hub.link("Anita", "Chitra"); await tick(); // Chitra (online) is the gateway
    const r = await c.syncNow();
    expect(r).toEqual({ ok: true, note: "Synced" });
    await tick(40);
    await waitFor(() => a.state.messages[sos.id].status === "delivered"); // the signed server receipt came back over the mesh

    const t = await adminToken();
    const ev = (await admin("/admin/events?type=sos", t)).events.find((e: any) => e.uid === a.session!.uid);
    expect(ev.lat).toBeCloseTo(30.73);
    const del = (await admin("/admin/deliveries", t)).deliveries.filter((d: any) => d.sender_uid === a.session!.uid);
    expect(del.map((d: any) => d.to).sort()).toEqual(["preset:ndrf", "tel:+919999911111"]);
  });

  it("audit logs from JavaScript verify on the server; sealed chat arrives through the inbox; reports reveal one message", async () => {
    const hub = new MemoryHub();
    const suffix = String(Date.now()).slice(-6);
    const x = await makePhone(hub, "Xena", "97" + suffix + "01");
    const y = await makePhone(hub, "Yash", "97" + suffix + "02");
    hub.link("Xena", "Yash"); await tick(); await tick();
    x.sendChat(ROOM, "hello room"); await tick();
    const m = x.sendChat(`uid:${y.session!.uid}`, "meet at the school gate"); await tick(); await tick();
    expect(y.messagesIn(`uid:${x.session!.uid}`)[0].text).toBe("meet at the school gate");
    expect(["relayed", "uploaded"]).toContain(m.status); // x is online here, so it may already be uploaded
    expect((await x.syncNow()).ok).toBe(true);
    expect((await y.syncNow()).ok).toBe(true);
    const t = await adminToken();
    const verify = (await admin("/admin/audit/verify", t)).devices.filter((d: any) => [x.session!.deviceId, y.session!.deviceId].includes(d.device_id));
    expect(verify.length).toBe(2);
    expect(verify.every((d: any) => d.ok)).toBe(true);
    // Yash reports the sealed message and reveals only that one message's key.
    const incoming = y.messagesIn(`uid:${x.session!.uid}`)[0];
    y.reportMessage(incoming.id, "threatening", true);
    await tick(50);
    const reports = (await admin("/admin/reports", t)).reports.filter((r: any) => r.accused_name === "Xena");
    expect(reports.length).toBe(1);
    expect(reports[0].sig_ok && reports[0].log_match === "match").toBe(true);
    const detail = await admin(`/admin/reports/${reports[0].id}`, t);
    expect(detail.plaintext).toBe("meet at the school gate");
  });

  it("a sealed photo can be reported: the admin gets it only because the reporter revealed that one key", async () => {
    const hub = new MemoryHub();
    const suffix = String(Date.now()).slice(-6);
    const p = await makePhone(hub, "Pia", "95" + suffix + "01");
    const q = await makePhone(hub, "Quin", "95" + suffix + "02");
    hub.link("Pia", "Quin"); await tick(); await tick();
    const jpeg = new Uint8Array(2500); crypto.getRandomValues(jpeg); jpeg[0] = 0xff; jpeg[1] = 0xd8; jpeg[2] = 0xff;
    const url = jpegToDataUrl(jpeg)!;
    p.sendImage(`uid:${q.session!.uid}`, url); await tick(); await tick();
    const got = q.messagesIn(`uid:${p.session!.uid}`)[0];
    expect(got.image).toBe(url);
    q.reportMessage(got.id, "Explicit content", true);
    await tick(80);
    const t = await adminToken();
    const rep = (await admin("/admin/reports", t)).reports.find((r: any) => r.accused_name === "Pia");
    const detail = await admin(`/admin/reports/${rep.id}`, t);
    expect(detail.is_image).toBe(true);
    expect(detail.plaintext).toBe(url);
  });

  it("an SOS reaches the server within 2 seconds of reaching a phone that has internet (no waiting for a timer)", async () => {
    const hub = new MemoryHub();
    const suffix = String(Date.now()).slice(-6);
    const trapped = await makePhone(hub, "Tara", "94" + suffix + "01");
    const gateway = await makePhone(hub, "Gita", "94" + suffix + "02");
    trapped.api = () => ({ ping: async () => { throw new Error("offline"); } }) as any;
    await tick(300); // let the gateway's first sync finish so it knows it is online
    const t = await adminToken();
    hub.link("Tara", "Gita"); await tick();
    const t0 = Date.now();
    trapped.sendSos("Landslide, need help", { lat: 30.7, lon: 79.0 });
    let seenAt = 0;
    while (Date.now() - t0 < 5000) {
      const ev = (await admin("/admin/events?type=sos", t)).events.find((e: any) => e.uid === trapped.session!.uid);
      if (ev) { seenAt = Date.now() - t0; break; }
      await tick(20);
    }
    console.log(`SOS reached the server ${seenAt} ms after it was sent`);
    expect(seenAt).toBeGreaterThan(0);
    expect(seenAt).toBeLessThan(2000);
    expect(gateway.state.beacons[trapped.session!.uid]).toBeTruthy();
  });

  it("an official's alert needs Tier 2, which the admin grants and the phone picks up when it renews", async () => {
    const hub = new MemoryHub();
    const suffix = String(Date.now()).slice(-6);
    const o = await makePhone(hub, "Officer", "96" + suffix + "01");
    expect(() => o.sendAlert("Evacuate sector 4")).toThrow();
    const t = await adminToken();
    await admin(`/admin/users/${o.session!.uid}/tier`, t, { tier: 2 });
    (o as any).lastRenew = 0;
    await o.syncNow();
    expect(o.session!.tier).toBe(2);
    expect(() => o.sendAlert("Evacuate sector 4", "critical")).not.toThrow();
  });
});
