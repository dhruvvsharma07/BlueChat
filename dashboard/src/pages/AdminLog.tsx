import { useLoad } from "../api";
import { Empty, ErrorLine, PageHead, fullTime } from "../ui";

export function AdminLog() {
  const { data, error } = useLoad<{ log: any[] }>("/admin/log", 8000);
  return (
    <>
      <PageHead title="Admin log" />
      <p className="muted" style={{ maxWidth: "70ch", marginTop: -6 }}>Accountability applies to admins too. Every action, and every time someone opens a report or looks up a person's records, is written here.</p>
      <ErrorLine msg={error} />
      <div className="panel scroll-x">
        {(data?.log ?? []).length === 0 ? <Empty>No admin activity yet.</Empty> : (
          <table><thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Target</th><th>Note</th></tr></thead><tbody>{data!.log.map((l) => (
            <tr key={l.id}><td>{fullTime(l.created_at)}</td><td>{l.admin}</td><td>{l.action.replace(/_/g, " ")}</td><td className="mono">{l.target}</td><td className="muted">{l.note}</td></tr>
          ))}</tbody></table>
        )}
      </div>
    </>
  );
}
