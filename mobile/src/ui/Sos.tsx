import { useEffect, useRef, useState } from "react";
import { bearingDegrees, compass, distanceMeters, prettyDistance, timeAgo } from "../core/format";
import { getBattery, getLocation } from "../core/geo";
import { useNode, useNow } from "./hooks";
import { PathTracker, TierBadge, Empty, useToast } from "./parts";

const TEMPLATES = ["Trapped", "Injured", "Need water", "Need shelter", "Medical help", "Someone is missing"];
const HOLD_MS = 1200;
const C = 2 * Math.PI * 100;

export function SosScreen() {
  const node = useNode();
  const toast = useToast();
  const now = useNow(5000);
  const [picked, setPicked] = useState<string[]>([]);
  const [extra, setExtra] = useState("");
  const [cc, setCc] = useState("");
  const [progress, setProgress] = useState(0);
  const [locNote, setLocNote] = useState("Finding your location");
  const raf = useRef(0);
  const startedAt = useRef(0);
  const fired = useRef(false);

  async function refreshLoc() {
    const l = await getLocation();
    if (l) { node.setLocation(l); setLocNote(`Location ready, accurate to about ${l.acc ?? "?"} m`); }
    else setLocNote(node.state.lastLoc ? "No new fix. The last known position will be used." : "No location. Allow location access, or the SOS goes out without a position.");
  }
  useEffect(() => { void refreshLoc(); const t = setInterval(refreshLoc, 60000); return () => clearInterval(t); /* eslint-disable-next-line */ }, []);

  async function fire() {
    const l = (await getLocation()) ?? (node.state.lastLoc ? { lat: node.state.lastLoc.lat, lon: node.state.lastLoc.lon, acc: node.state.lastLoc.acc } : null);
    const text = [...picked, extra.trim()].filter(Boolean).join(". ") || "I need help";
    const phones = cc.split(/[,\n]/).map((x) => x.replace(/[^\d+]/g, "")).filter((x) => x.replace(/\D/g, "").length >= 10)
      .map((x) => "tel:" + (x.startsWith("+") ? x : x.length === 10 ? "+91" + x : "+" + x));
    node.sendSos(text, l, await getBattery(), phones);
    navigator.vibrate?.(250);
    toast("SOS saved. It is being passed to every phone in range.");
  }

  function begin(e: React.SyntheticEvent) {
    e.preventDefault();
    if (raf.current) return;
    fired.current = false;
    startedAt.current = performance.now();
    const tick = () => {
      const p = Math.min(1, (performance.now() - startedAt.current) / HOLD_MS);
      setProgress(p);
      if (p >= 1) { fired.current = true; raf.current = 0; setProgress(0); void fire(); return; }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }
  function cancel() { if (raf.current) cancelAnimationFrame(raf.current); raf.current = 0; setProgress(0); }

  const mine = Object.values(node.state.messages).filter((m) => m.dir === "out" && m.kind === "sos").sort((a, b) => b.ts - a.ts)[0];
  const myLoc = node.state.lastLoc;
  const beacons = Object.values(node.state.beacons).filter((b) => b.uid !== node.session?.uid).sort((a, b) => b.seenAt - a.seenAt);
  const checkins = Object.values(node.state.checkins).filter((b) => b.uid !== node.session?.uid).sort((a, b) => b.seenAt - a.seenAt);

  async function checkin(s: "safe" | "injured" | "need_help") {
    const l = (await getLocation()) ?? null;
    node.sendStatus(s, "", l);
    toast(s === "safe" ? "Marked as safe." : s === "injured" ? "Marked as injured." : "Marked as needing help.");
  }

  const beaconBlock = (
    <>
      <div className="section-title">SOS heard near you</div>
      {beacons.length === 0 ? <div className="card"><Empty title="No SOS signals nearby">If someone close to you sends one, it shows up here with the direction to walk.</Empty></div> : (
        <div className="list">
          {beacons.map((b) => {
            const d = myLoc && b.loc ? distanceMeters(myLoc, b.loc) : null;
            const bearing = myLoc && b.loc ? bearingDegrees(myLoc, b.loc) : null;
            return (
              <div key={b.uid} className="item beacon" style={{ cursor: "default" }}>
                <span className="grow">
                  <b>{b.name} <TierBadge tier={b.tier} /></b>
                  <span>{b.text}</span>
                  <span className="meta">Heard {timeAgo(b.seenAt, now)}{b.bat != null ? `, battery ${b.bat}%` : ""}{b.loc ? "" : ", no position sent"}</span>
                  {d != null && bearing != null && <span className="bearing">{prettyDistance(d)} to the {compass(bearing)}</span>}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </>
  );

  return (
    <div className="screen">
      {beacons.length > 0 && <div style={{ marginBottom: 6 }}>{beaconBlock}</div>}
      <div className="sos-hero">
        <button className={`sos-btn ${progress > 0 ? "holding" : ""}`} onPointerDown={begin} onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel}
          onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) begin(e); }} onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") cancel(); }}
          onContextMenu={(e) => e.preventDefault()} aria-label="Hold for one second to send an SOS">
          <svg viewBox="0 0 220 220"><circle className="track" cx="110" cy="110" r="100" /><circle className="prog" cx="110" cy="110" r="100" strokeDasharray={C} strokeDashoffset={C * (1 - progress)} /></svg>
          <span><span className="label">SOS</span><span className="sub">Hold to send</span></span>
        </button>
        <div className="muted small" aria-live="polite">{locNote}</div>
      </div>

      <div className="section-title">What is happening</div>
      <div className="chips" role="group" aria-label="Quick messages">
        {TEMPLATES.map((t) => <button key={t} className="chip" aria-pressed={picked.includes(t)} onClick={() => setPicked((p) => p.includes(t) ? p.filter((x) => x !== t) : [...p, t])}>{t}</button>)}
      </div>
      <div className="stack" style={{ marginTop: 10 }}>
        <input className="input" placeholder="Add details, like how many people" value={extra} onChange={(e) => setExtra(e.target.value)} maxLength={200} aria-label="Details" />
        <input className="input" placeholder="Also tell these phone numbers (optional)" value={cc} onChange={(e) => setCc(e.target.value)} inputMode="tel" aria-label="Phone numbers to notify" />
        <div className="muted small">The NDRF control room is always included. Everything is signed, so it cannot be forged.</div>
      </div>

      {mine && (<><div className="section-title">Your last SOS</div><div className="card"><b>{mine.text}</b><div className="muted small">{timeAgo(mine.ts, now)}</div><PathTracker status={mine.status} reason={mine.failReason} /></div></>)}

      <div className="section-title">I am</div>
      <div className="status-row">
        <button className="status-btn safe" onClick={() => checkin("safe")}>Safe</button>
        <button className="status-btn injured" onClick={() => checkin("injured")}>Injured</button>
        <button className="status-btn need_help" onClick={() => checkin("need_help")}>Need help</button>
      </div>

      {beacons.length === 0 && beaconBlock}

      {checkins.length > 0 && (<><div className="section-title">Check-ins</div><div className="list">{checkins.map((b) => (
        <div key={b.uid} className={`item beacon ${b.detail}`} style={{ cursor: "default" }}><span className="grow"><b>{b.name}: {b.detail === "safe" ? "Safe" : b.detail === "injured" ? "Injured" : "Needs help"}</b><span className="meta">{timeAgo(b.seenAt, now)}</span></span></div>
      ))}</div></>)}
    </div>
  );
}
