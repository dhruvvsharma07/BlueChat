import { useState } from "react";
import { timeAgo } from "../core/format";
import { useNode, useNow } from "./hooks";
import { Icon } from "./icons";
import { Empty, useToast } from "./parts";

export function AlertsScreen() {
  const node = useNode();
  const toast = useToast();
  const now = useNow();
  const [text, setText] = useState("");
  const [sev, setSev] = useState<"info" | "warning" | "critical">("warning");
  const [err, setErr] = useState("");
  const alerts = node.alertsList();
  const official = (node.session?.tier ?? 1) >= 2;

  function send() {
    try { node.sendAlert(text, sev); setText(""); setErr(""); toast("Alert sent to every phone in range."); }
    catch (e: any) { setErr(e.message); }
  }

  return (
    <div className="screen">
      {alerts.length === 0 ? <div className="card"><Empty title="No alerts">Official warnings appear here, even when you are offline, once any phone nearby has received them.</Empty></div> : (
        <div className="list">
          {alerts.map((a) => (
            <div key={a.id} className={`card alert ${a.sev}`}>
              <div className="row"><b className="grow">{a.title}</b>
                {a.official ? <span className="badge badge-signed"><Icon name="lock" /> Signed by BlueChat</span> : <span className="badge badge-official"><Icon name="star" /> Official</span>}
              </div>
              <div style={{ marginTop: 4 }}>{a.body}</div>
              <div className="muted small" style={{ marginTop: 6 }}>{a.area ? a.area + ". " : ""}{timeAgo(a.ts, now)}</div>
            </div>
          ))}
        </div>
      )}
      {official ? (
        <>
          <div className="section-title">Send an alert to everyone in range</div>
          <div className="card stack">
            <textarea className="textarea" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="What should people do?" maxLength={400} aria-label="Alert text" />
            <div className="chips" role="group" aria-label="Severity">
              {(["info", "warning", "critical"] as const).map((s) => <button key={s} className="chip" aria-pressed={sev === s} onClick={() => setSev(s)}>{s === "info" ? "Information" : s === "warning" ? "Warning" : "Critical"}</button>)}
            </div>
            {err && <div className="error" role="alert">{err}</div>}
            <button className="btn" onClick={send} disabled={!text.trim()}>Send alert</button>
          </div>
        </>
      ) : (
        <div className="muted small" style={{ marginTop: 14 }}>Only verified officials can send alerts. Anything you see marked Official was signed, so it cannot be faked.</div>
      )}
    </div>
  );
}
