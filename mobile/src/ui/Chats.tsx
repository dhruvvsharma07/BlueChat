import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { ROOM } from "../core/node";
import { clock, timeAgo } from "../core/format";
import type { Msg } from "../core/types";
import { compressPhoto } from "../core/image";
import { imageGuard } from "../core/imageGuard";
import { ImageBubble } from "./ImageBubble";
import { useNode, useNow } from "./hooks";
import { Icon } from "./icons";
import { PathTracker, Sheet, TierBadge, Empty, statusNote, useToast } from "./parts";

const isOutside = (t: string) => t.startsWith("tel:") || t.startsWith("preset:");

export function ChatList({ open }: { open: (thread: string) => void }) {
  const node = useNode();
  const now = useNow();
  const [composeOpen, setComposeOpen] = useState(false);
  const roomMsgs = node.messagesIn(ROOM);
  const nearby = node.nearby();
  const threads = node.threads().filter((t) => t.id !== ROOM);
  const metOffline = Object.values(node.state.peers).filter((p) => p.uid !== node.session?.uid && !node.isNearby(p.uid));

  return (
    <div className="screen">
      <div className="section-title">Nearby now</div>
      {nearby.length === 0 ? (
        <div className="card"><Empty title="No phones in range yet">Anything you send is kept on this phone and passed on when someone comes close.</Empty></div>
      ) : (
        <div className="list">
          {nearby.map((p) => (
            <button key={p.uid} className={`item ${p.tier >= 2 ? "official" : ""}`} onClick={() => open(`uid:${p.uid}`)}>
              <span className="nearby-dot" />
              <span className="grow"><b>{p.name} <TierBadge tier={p.tier} /></b><span className="meta">In range. Tap to chat privately.</span></span>
            </button>
          ))}
        </div>
      )}

      <div className="section-title">Everyone around you</div>
      <button className="item room" onClick={() => open(ROOM)}>
        <Icon name="radio" size={22} />
        <span className="grow"><b>Nearby room</b><span className="meta">{lastLine(roomMsgs[roomMsgs.length - 1]) || "Say hello to anyone in range"}</span></span>
      </button>

      <div className="section-title">Conversations</div>
      {threads.length === 0 ? <div className="card"><Empty title="Nothing yet" /></div> : (
        <div className="list">
          {threads.map((t) => {
            const peer = t.id.startsWith("uid:") ? node.state.peers[t.id.slice(4)] : undefined;
            return (
              <button key={t.id} className={`item ${isOutside(t.id) ? "outside" : peer && peer.tier >= 2 ? "official" : ""}`} onClick={() => open(t.id)}>
                <span className="grow"><b>{t.title} {peer && <TierBadge tier={peer.tier} />}</b><span className="meta">{lastLine(t.last)}</span></span>
                <span className="meta">{timeAgo(t.last.ts, now)}</span>
              </button>
            );
          })}
        </div>
      )}

      {metOffline.length > 0 && (
        <>
          <div className="section-title">People you have met</div>
          <div className="list">
            {metOffline.slice(0, 8).map((p) => (
              <button key={p.uid} className="item" onClick={() => open(`uid:${p.uid}`)}>
                <span className="nearby-dot off" />
                <span className="grow"><b>{p.name}</b><span className="meta">Out of range. Messages wait until you are close.</span></span>
              </button>
            ))}
          </div>
        </>
      )}

      <div style={{ height: 16 }} />
      <button className="btn secondary" style={{ width: "100%" }} onClick={() => setComposeOpen(true)}>Message someone outside the area</button>
      {composeOpen && <OutsideSheet close={() => setComposeOpen(false)} open={(t) => { setComposeOpen(false); open(t); }} />}
    </div>
  );
}

function lastLine(m?: Msg) {
  if (!m) return "";
  return (m.dir === "out" ? "You: " : "") + m.text;
}

function OutsideSheet({ close, open }: { close: () => void; open: (t: string) => void }) {
  const node = useNode();
  const toast = useToast();
  const presets = node.state.presets;
  const [mode, setMode] = useState<"preset" | "tel">(presets.length ? "preset" : "tel");
  const [preset, setPreset] = useState(presets[0]?.id ?? "");
  const [tel, setTel] = useState("");
  const [text, setText] = useState("");
  const [err, setErr] = useState("");

  function send() {
    try {
      let to = "";
      if (mode === "preset") to = `preset:${preset}`;
      else {
        const digits = tel.replace(/[^\d+]/g, "");
        if (digits.replace(/\D/g, "").length < 10) return setErr("Enter the full phone number, with country code if it is outside India.");
        to = `tel:${digits.startsWith("+") ? digits : digits.length === 10 ? "+91" + digits : "+" + digits}`;
      }
      node.sendChat(to, text);
      toast("Saved. It will go out when any phone finds the internet.");
      open(to);
    } catch (e: any) { setErr(e.message); }
  }

  return (
    <Sheet title="Message someone outside" onClose={close}>
      <p className="muted" style={{ margin: 0 }}>This message waits on your phone and is passed from phone to phone. When any of them reaches the internet, it is uploaded and delivered.</p>
      <div className="chips" role="group" aria-label="Who to message">
        <button className="chip" aria-pressed={mode === "preset"} onClick={() => setMode("preset")}>Emergency contact</button>
        <button className="chip" aria-pressed={mode === "tel"} onClick={() => setMode("tel")}>Phone number</button>
      </div>
      {mode === "preset" ? (
        <div className="field"><label htmlFor="preset">Who</label>
          <select id="preset" className="input" value={preset} onChange={(e) => setPreset(e.target.value)}>{presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></div>
      ) : (
        <div className="field"><label htmlFor="tel">Phone number</label><input id="tel" className="input" inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="98765 43210" /></div>
      )}
      <div className="field"><label htmlFor="body">Message</label><textarea id="body" className="textarea" rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={600} /></div>
      {err && <div className="error" role="alert">{err}</div>}
      <button className="btn" onClick={send} disabled={!text.trim()}>Save and send</button>
    </Sheet>
  );
}

export function ChatView({ thread, back }: { thread: string; back: () => void }) {
  const node = useNode();
  const toast = useToast();
  const now = useNow();
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [reporting, setReporting] = useState<Msg | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const msgs = node.messagesIn(thread);
  const peer = thread.startsWith("uid:") ? node.state.peers[thread.slice(4)] : undefined;
  const outside = isOutside(thread);
  const near = peer ? node.isNearby(peer.uid) : false;

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);

  function send() {
    try { node.sendChat(thread, text); setText(""); setErr(""); }
    catch (e: any) { setErr(e.message); }
  }

  async function pickPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true); setErr("");
    try {
      const url = await compressPhoto(file);
      // The sender's phone checks too, so nobody sends explicit photos by accident.
      // If the check cannot run, the photo may still go (an emergency photo matters), and receivers check it themselves.
      if ((await imageGuard.check(url)).state === "flagged") { setErr("This photo looks explicit, so BlueChat will not send it."); return; }
      node.sendImage(thread, url);
    } catch (x: any) { setErr(x.message); }
    finally { setBusy(false); }
  }

  const sub = thread === ROOM ? "Everyone in range can read this. It is not private."
    : peer ? (near ? "In range. Messages are end-to-end encrypted." : "Out of range. Your message waits and goes out when a phone can carry it.")
    : outside ? "Goes out through the internet when any phone nearby finds it." : "";

  return (
    <div className="app">
      <div className="chat-head">
        <button className="back" onClick={back} aria-label="Back"><Icon name="back" /></button>
        <div className="grow"><h3>{node.threadTitle(thread)} {peer && <TierBadge tier={peer.tier} />}</h3><div className="muted small">{sub}</div></div>
      </div>
      <div className="msgs" aria-live="polite">
        {msgs.length === 0 && <Empty title="No messages yet">{thread === ROOM ? "Write something for the phones around you." : "Your first message starts the conversation."}</Empty>}
        {msgs.map((m) => (
          <div key={m.id} style={{ display: "contents" }}>
            <div className={`bubble ${m.dir === "out" ? "me" : ""}`}>
              {m.dir === "in" && <div className="who">{m.fromName} <TierBadge tier={m.fromTier} /></div>}
              {m.image ? <ImageBubble msg={m} onReport={() => setReporting(m)} /> : <div>{m.text}</div>}
              <div className="foot">
                <span>{clock(m.ts)}{m.dir === "out" && !outside ? `  ${m.status === "queued" ? "Waiting" : m.status === "relayed" ? "Sent" : m.status === "failed" ? "Failed" : "Delivered"}` : ""}</span>
                {m.dir === "in" && !m.image && <button className="linkbtn" onClick={() => setReporting(m)}>Report</button>}
              </div>
            </div>
            {m.dir === "out" && outside && <div className="card" style={{ alignSelf: "flex-end", width: "84%" }}><PathTracker status={m.status} reason={m.failReason} /></div>}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {err && <div className="error" style={{ margin: "0 12px 8px" }} role="alert">{err}</div>}
      <div className="composer">
        {!outside || thread.startsWith("preset:") ? (
          <>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickPhoto} />
            <button className="attach" onClick={() => fileRef.current?.click()} disabled={busy} aria-label="Send a photo"><Icon name="clip" /></button>
          </>
        ) : null}
        <textarea className="input" rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message" maxLength={1000}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} aria-label="Message" />
        <button className="send" onClick={send} aria-label="Send" disabled={!text.trim()}><Icon name="send" /></button>
      </div>
      {reporting && <ReportSheet msg={reporting} close={() => setReporting(null)} done={() => { setReporting(null); toast("Report saved. It reaches the admin when you are next online."); }} />}
    </div>
  );
}

const REASONS = ["Threat", "Harassment", "Explicit content", "Spam", "Other"];

function ReportSheet({ msg, close, done }: { msg: Msg; close: () => void; done: () => void }) {
  const node = useNode();
  const [reason, setReason] = useState(msg.image ? "Explicit content" : REASONS[0]);
  const [reveal, setReveal] = useState(Boolean(msg.key) || msg.to === ROOM);
  return (
    <Sheet title="Report this message" onClose={close}>
      <p className="muted" style={{ margin: 0 }}>The admin can check that <b>{msg.fromName}</b> really sent it, because every message is signed. {statusNote.received === "Received." && ""}</p>
      <div className="chips" role="group" aria-label="Reason">{REASONS.map((r) => <button key={r} className="chip" aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}</div>
      <label className="check"><input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} />
        <span><b>Include the message text</b><br /><span className="muted small">Shares only this one message with the admin. Without it, the admin can verify the sender but cannot read the text.</span></span></label>
      <button className="btn danger" onClick={() => { node.reportMessage(msg.id, reason, reveal); done(); }}>Send report</button>
    </Sheet>
  );
}
