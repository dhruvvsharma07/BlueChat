import { Link } from "react-router-dom";
import { useLoad } from "../api";
import { Badge, Empty, ErrorLine, PageHead, when } from "../ui";

export function Situation() {
  const stats = useLoad<any>("/admin/stats", 4000);
  const events = useLoad<{ events: any[] }>("/admin/events", 3000);
  const reports = useLoad<{ reports: any[] }>("/admin/reports?status=open", 4000);
  const log = useLoad<{ log: any[] }>("/admin/log", 8000);
  const s = stats.data;
  const openSos = (events.data?.events ?? []).filter((e) => e.type === "sos" && e.state !== "resolved");
  const openReports = reports.data?.reports ?? [];

  const figs: [string, number | undefined, string, boolean][] = [
    ["open SOS", s?.open_sos, "alarm", (s?.open_sos ?? 0) > 0],
    ["reports to review", s?.open_reports, "alarm", (s?.open_reports ?? 0) > 0],
    ["broken record chains", s?.broken_chains, "alarm", (s?.broken_chains ?? 0) > 0],
    ["people", s?.users, "", false], ["officials", s?.officials, "", false],
    ["active devices", s?.devices, "", false], ["outbound messages", s?.deliveries, "", false],
  ];

  return (
    <>
      <PageHead title="Situation" />
      <ErrorLine msg={stats.error} />
      <div className="ribbon" role="group" aria-label="Current figures">
        {figs.map(([label, n, , alarm]) => <div key={label} className={`fig ${alarm ? "alarm" : ""}`}><b>{n ?? "-"}</b><span>{label}</span></div>)}
      </div>

      <h2 className="sec">Needs attention</h2>
      <div className="panel">
        {openSos.length + openReports.length === 0 ? <Empty>Nothing waiting. New SOS signals and reports appear here the moment a phone uploads them.</Empty> : (
          <table><thead><tr><th>What</th><th>Who</th><th>Detail</th><th>Received</th><th /></tr></thead><tbody>
            {openSos.map((e) => <tr key={"s" + e.id}><td><Badge tone="bad">SOS</Badge></td><td>{e.name}</td><td>{e.text || "No text"}{e.lat == null && <span className="muted small"> (no position)</span>}</td><td>{when(e.received_at)}</td><td><Link to="/sos">Open map</Link></td></tr>)}
            {openReports.map((r) => <tr key={"r" + r.id}><td><Badge tone="warn">Report</Badge></td><td>{r.accused_name}</td><td>{r.reason || "No reason given"}</td><td>{when(r.created_at)}</td><td><Link to="/reports">Review</Link></td></tr>)}
          </tbody></table>
        )}
      </div>

      <h2 className="sec">Recent admin activity</h2>
      <div className="panel">
        {(log.data?.log ?? []).length === 0 ? <Empty>No admin actions yet.</Empty> : (
          <table><tbody>{log.data!.log.slice(0, 8).map((l) => <tr key={l.id}><td>{l.admin}</td><td>{l.action.replace(/_/g, " ")}</td><td className="mono">{l.target}</td><td className="muted">{when(l.created_at)}</td></tr>)}</tbody></table>
        )}
      </div>
    </>
  );
}
