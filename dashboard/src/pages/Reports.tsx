import { useState } from "react";
import { call, useLoad } from "../api";
import { Badge, Empty, ErrorLine, PageHead, fullTime, when } from "../ui";

const tone = (s: string) => (s === "open" ? "warn" : s === "suspended" ? "bad" : "muted") as "warn" | "bad" | "muted";

export function Reports() {
  const list = useLoad<{ reports: any[] }>("/admin/reports", 4000);
  const [sel, setSel] = useState<number | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");

  async function pick(id: number) {
    setSel(id); setErr(""); setNote("");
    try { setDetail(await call(`/admin/reports/${id}`)); } catch (e: any) { setErr(e.message); }
  }
  async function reverify() { try { setDetail(await call(`/admin/reports/${sel}/verify`, {})); } catch (e: any) { setErr(e.message); } }
  async function decide(action: "suspend" | "dismiss") {
    setErr("");
    try { setDetail(await call(`/admin/reports/${sel}/action`, { action, note })); list.reload(); } catch (e: any) { setErr(e.message); }
  }

  const reports = list.data?.reports ?? [];
  const d = detail;
  return (
    <>
      <PageHead title="Reports" />
      <ErrorLine msg={list.error || err} />
      <div className="split">
        <div className="panel">
          {reports.length === 0 ? <Empty>No reports. When someone taps Report on a message, it shows up here.</Empty> : (
            <div className="rowlist">{reports.map((r) => (
              <button key={r.id} className={`rowitem ${r.status === "open" ? "open" : "done"} ${sel === r.id ? "sel" : ""}`} onClick={() => pick(r.id)}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b>{r.accused_name}</b><Badge tone={tone(r.status)}>{r.status}</Badge></div>
                <div className="muted small">{r.reason || "No reason"} · {when(r.created_at)}</div>
              </button>
            ))}</div>
          )}
        </div>

        <div className="panel detail">
          {!d ? <Empty>Pick a report to check it.</Empty> : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "start" }}>
                <div><h2>Report #{d.id} against {d.accused_name}</h2><div className="muted small">Reason: {d.reason || "none"} · received {fullTime(d.created_at)}</div></div>
                <Badge tone={tone(d.status)}>{d.status}</Badge>
              </div>
              <h3 style={{ marginTop: 16 }}>Can we trust this report?</h3>
              <ul className="checks">
                <Check ok={d.cert_ok} title="Sender had a valid BlueChat pass" body={d.cert_ok ? "The pass was issued by this server, so the sender is a registered account." : "The pass was not issued by this server."} />
                <Check ok={d.sig_ok} title="The message really came from that account" body={d.sig_ok ? "Its digital signature matches the sender's key. It cannot have been changed or forged by the reporter." : "The signature does not match."} />
                <Check ok={d.log_match === "match"} na={d.log_match !== "match"} title="It appears in the activity record" body={d.log_match === "match" ? "A matching hash was uploaded by a phone before this report." : "No phone has uploaded a matching record yet. This can happen if the phones have not synced."} />
                <Check ok={d.has_plaintext} na={!d.has_plaintext} title={d.is_image ? "Photo shared by the reporter" : "Text shared by the reporter"} body={d.has_plaintext ? "The reporter chose to reveal this one message." : "The reporter did not share the content. Only the sender and signature can be checked."} />
              </ul>
              {d.is_image ? <ReportPhoto key={d.id} id={d.id} src={d.plaintext} /> : d.plaintext != null && <div className="quote">{d.plaintext}</div>}
              <p className="mono muted" style={{ overflowWrap: "anywhere" }}>message hash {d.msg_hash}</p>

              {d.status === "open" ? (
                <>
                  <div className="field"><label htmlFor="n">Note for the record</label><input id="n" className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button className="btn danger" disabled={!d.sig_ok} onClick={() => { if (confirm(`Suspend ${d.accused_name} and revoke their devices?`)) decide("suspend"); }}>Suspend sender</button>
                    <button className="btn secondary" onClick={() => decide("dismiss")}>Dismiss report</button>
                    <button className="btn secondary" onClick={reverify}>Check again</button>
                  </div>
                </>
              ) : <p className="muted">Decided {fullTime(d.decided_at)}{d.note ? `: ${d.note}` : ""}</p>}
              <p className="muted small" style={{ marginTop: 12 }}>Opening this report was logged in the admin log.</p>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** Reported photos can be explicit, so they stay blurred until the admin chooses to open them. Opening is logged. */
function ReportPhoto({ id, src }: { id: number; src: string }) {
  const [shown, setShown] = useState(false);
  async function open() { try { await call(`/admin/reports/${id}/image-opened`, {}); } catch { /* still show: the report open was logged */ } setShown(true); }
  return (
    <div className="photo-box">
      <img className={shown ? "" : "blurred"} src={src} alt={shown ? "Reported photo" : "Hidden reported photo"} />
      {!shown && (
        <div className="cover">
          <b>Photo hidden</b>
          <span>Photos in reports can be explicit. Opening it is recorded in the admin log.</span>
          <button className="btn small" onClick={open}>Open photo</button>
        </div>
      )}
    </div>
  );
}

function Check({ ok, na, title, body }: { ok: boolean; na?: boolean; title: string; body: string }) {
  const cls = na ? "na" : ok ? "yes" : "no";
  return <li className={cls}><span className="mark">{na ? "-" : ok ? "✓" : "×"}</span><span><b>{title}</b><br /><span className="muted small">{body}</span></span></li>;
}
