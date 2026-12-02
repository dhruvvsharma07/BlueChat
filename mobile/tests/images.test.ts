import { describe, expect, it } from "vitest";
import { b64e } from "../src/core/bytes";
import { signEnvelope } from "../src/core/crypto";
import { MemoryHub } from "../src/core/radio";
import { ROOM } from "../src/core/node";
import { EXPLICIT_THRESHOLD, ImageGuard, decide } from "../src/core/imageGuard";
import { MAX_IMAGE_BYTES, isJpeg, jpegToDataUrl } from "../src/core/image";
import { phone, tick } from "./helpers";

// A stand-in "photo": random bytes that start like a JPEG. (The classifier itself is tested in the browser.)
const fakeJpeg = (n = 3000) => {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff;
  return b;
};
const asUrl = (b: Uint8Array) => jpegToDataUrl(b)!;

describe("blur decision", () => {
  it("hides anything that looks explicit and shows ordinary photos", () => {
    expect(decide({ Neutral: 0.96, Drawing: 0.02, Sexy: 0.01, Porn: 0.005, Hentai: 0.005 }).state).toBe("safe");
    expect(decide({ Neutral: 0.6, Porn: 0.3 }).state).toBe("flagged");
    expect(decide({ Neutral: 0.7, Hentai: EXPLICIT_THRESHOLD + 0.01 }).state).toBe("flagged");
    expect(decide({ Neutral: 0.3, Porn: 0.12, Hentai: 0.12 }).state).toBe("safe"); // 0.24 combined, just under
    expect(decide({ Neutral: 0.3, Sexy: 0.6 }).state).toBe("flagged");
  });

  it("fails closed: if the model cannot run, the verdict is unknown (the app keeps the photo hidden)", async () => {
    let calls = 0;
    const guard = new ImageGuard(async () => { calls++; throw new Error("model failed to load"); });
    expect((await guard.check("data:image/jpeg;base64,AAAA")).state).toBe("unknown");
    expect((await guard.check("data:image/jpeg;base64,AAAA")).state).toBe("unknown");
    expect(calls).toBe(2); // it retries rather than staying broken forever
  });

  it("remembers verdicts so a photo is only classified once", async () => {
    let runs = 0;
    const guard = new ImageGuard(async () => ({ classify: async () => { runs++; return { Neutral: 0.99 }; } }));
    await guard.check("data:image/jpeg;base64,QUJD"); await guard.check("data:image/jpeg;base64,QUJD");
    expect(runs).toBe(1);
  });
});

describe("photos over the mesh", () => {
  it("sends a photo to the nearby room and every phone in range gets the same picture", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b");
    hub.link("u_a", "u_b"); await tick();
    const url = asUrl(fakeJpeg());
    a.sendImage(ROOM, url); await tick();
    expect(b.messagesIn(ROOM)[0].image).toBe(url);
    expect(a.messagesIn(ROOM)[0].image).toBe(url);
  });

  it("seals direct photos so relays cannot see them, and keeps the one-time key for reporting", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b"), c = phone(hub, "u_c");
    hub.link("u_a", "u_b"); hub.link("u_b", "u_c"); await tick(); await tick();
    a.state.peers["u_c"] = c.state.peers["u_c"] ?? { uid: "u_c", name: "C", tier: 1, signPub: c.state.identity!.signPub, boxPub: c.state.identity!.boxPub, cert: "", seenAt: 0 };
    const bytes = fakeJpeg(4000);
    a.sendImage("uid:u_c", asUrl(bytes)); await tick(); await tick();
    const got = c.messagesIn("uid:u_a")[0];
    expect(got.image).toBe(asUrl(bytes));
    expect(got.key).toBeTruthy();
    expect(JSON.stringify(b.state.carry)).not.toContain(b64e(bytes).slice(40, 120)); // the relay holds ciphertext only
    expect(b.messagesIn("uid:u_a")).toHaveLength(0);
  });

  it("refuses photos that are too big or addressed to a phone number", () => {
    const a = phone(new MemoryHub(), "u_a");
    expect(() => a.sendImage("tel:+919999911111", asUrl(fakeJpeg()))).toThrow(/not to phone numbers/);
    expect(() => a.sendImage(ROOM, asUrl(fakeJpeg(MAX_IMAGE_BYTES + 500)))).toThrow(/too large/);
    expect(() => a.sendImage(ROOM, "data:image/png;base64,AAAA")).toThrow();
  });

  it("never renders a 'photo' that is not really a JPEG, even when its sender signed it", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a"), b = phone(hub, "u_b");
    hub.link("u_a", "u_b"); await tick();
    // A modified app sends SVG (which can contain script) pretending to be a photo.
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const payload = { v: 1 as const, id: "evil" + Date.now(), t: "chat" as const, f: "u_a", to: ROOM, ts: Math.floor(Date.now() / 1000), b: { k: "img", img: b64e(svg) } };
    const env = signEnvelope(a.state.identity!, a.state.session!.cert, payload);
    b.ingest(env, 1, null);
    const got = b.messagesIn(ROOM)[0];
    expect(got.image).toBeUndefined();
    expect(got.text).toMatch(/could not be opened/);
    expect(isJpeg(svg)).toBe(false);
  });

  it("keeps only the newest 30 photos on the phone", async () => {
    const hub = new MemoryHub();
    const a = phone(hub, "u_a");
    for (let i = 0; i < 33; i++) a.sendImage(ROOM, asUrl(fakeJpeg(1500)));
    const withImage = Object.values(a.state.messages).filter((m) => m.image);
    expect(withImage).toHaveLength(30);
  });
});
