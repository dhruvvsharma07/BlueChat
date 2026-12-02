import { useState } from "react";
import { call, useLoad } from "../api";
import { Badge, Empty, ErrorLine, PageHead, when } from "../ui";

export function Alerts() {
  const alerts = useLoad<{ alerts: any[] }>("/admin/alerts", 6000);
  const deliveries = useLoad<{ deliveries: any[] }>("/admin/deliveries", 4000);
  const [title, setTitle] = useState(""); const [body, setBody] = useState(""); const [area, setArea] = useState("");
  const [severity, setSeverity] = useState("warning"); const [hours, setHours] = useState(24);
  const [err, setErr] = useState(""); const [ok, setOk] = useState("");

  async function send(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setOk("");
    try { await call("/admin/alerts", { title, body, area, severity, hours }); setTitle(""); setBody(""); setOk("Alert published. Phones receive it the next time they sync, then pass it on to phones around them."); alerts.reload(); }
    catch (x: any) { setErr(x.message); }
  }

  return (
    <>
      <PageHead title="Alerts and deliveries" />
      <div className="split">
        <form className="panel detail" onSubmit={send}>
          <h2>Publish an official alert</h2>
          <p className="muted small">Signed by the server, so phones can verify it offline and it cannot be faked.</p>
          <div className="field"><label htmlFor="t">Headline</label><input id="t" className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} /></div>
          <div className="field"><label htmlFor="b">What should people do?</label><textarea id="b" className="input" rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={600} /></div>
          <div className="field"><label htmlFor="a">Area (optional)</label><input id="a" className="input" value={area} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Odisha coast" maxLength={120} /></div>
          <div style={{ display: "flex", gap: 12 }}>
            <div className="field" style={{ flex: 1 }}><label htmlFor="s">Severity</label><select id="s" className="input" value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="info">Information</option><option value="warning">Warning</option><option value="critical">Critical</option></select></div>
            <div className="field" style={{ flex: 1 }}><label htmlFor="h">Stays active for</label><select id="h" className="input" value={hours} onChange={(e) => setHours(Number(e.target.value))}>{[6, 12, 24, 72, 240].map((h) => <option key={h} value={h}>{h < 48 ? `${h} hours` : `${h / 24} days`}</option>)}</select></div>
          </div>
          <ErrorLine msg={err} />{ok && <div className="quote">{ok}</div>}
          <button className="btn" disabled={title.trim().length < 3 || body.trim().length < 3}>Publish alert</button>
        </form>

        <div className="panel">
          {(alerts.data?.alerts ?? []).length === 0 ? <Empty>No alerts published yet.</Empty> : (
            <table><thead><tr><th>Alert</th><th>Severity</th><th>Status</th></tr></thead><tbody>{alerts.data!.alerts.map((a) => (
              <tr key={a.id}><td><b>{a.title}</b><div className="muted small">{a.area ? a.area + ". " : ""}{when(a.created_at)} by {a.created_by}</div></td>
                <td><Badge tone={a.severity === "critical" ? "bad" : a.severity === "warning" ? "warn" : "info"}>{a.severity}</Badge></td>
                <td>{a.active ? <Badge tone="ok">Active</Badge> : <Badge tone="muted">Expired</Badge>}</td></tr>
            ))}</tbody></table>
          )}
        </div>
      </div>

      <h2 className="sec">Outbound messages from phones</h2>
      <p className="muted small" style={{ marginTop: -4 }}>Demo mode: these are recorded here, not sent as real SMS or calls. A real SMS provider would plug in at this point.</p>
      <ErrorLine msg={deliveries.error} />
      <div className="panel scroll-x">
        {(deliveries.data?.deliveries ?? []).length === 0 ? <Empty>Nothing yet. SOS and messages to emergency contacts or phone numbers appear here once a phone uploads them.</Empty> : (
          <table><thead><tr><th>From</th><th>To</th><th>Kind</th><th>Channel</th><th>Status</th><th>Received</th></tr></thead><tbody>{deliveries.data!.deliveries.map((d) => (
            <tr key={d.id}><td><b>{d.sender_name}</b></td><td>{d.label || d.to}<div className="mono muted">{d.to}</div></td><td>{d.kind}</td><td>{d.channel === "sms-mock" ? "SMS (demo)" : "Contact (demo)"}</td><td><Badge tone="ok">{d.status}</Badge></td><td>{when(d.created_at)}</td></tr>
          ))}</tbody></table>
        )}
      </div>
    </>
  );
}
