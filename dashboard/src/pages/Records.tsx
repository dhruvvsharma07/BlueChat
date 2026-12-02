import { useMemo, useState } from "react";
import { call, useLoad } from "../api";
import { Badge, Empty, ErrorLine, PageHead, when } from "../ui";

export function Records() {
  const [uid, setUid] = useState("");
  const users = useLoad<{ users: any[] }>("/admin/users", 0);
  const audit = useLoad<{ entries: any[] }>(`/admin/audit?limit=200${uid ? `&uid=${encodeURIComponent(uid)}` : ""}`, 6000);
  const [chains, setChains] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const nameOf = useMemo(() => {
    const m: Record<string, string> = {};
    for (const u of users.data?.users ?? []) for (const d of u.devices) m[d.id] = d.label && !d.label.startsWith(u.name) ? `${u.name} (${d.label})` : u.name;
    return m;
  }, [users.data]);

  async function verify() { setErr(""); try { setChains((await call<{ devices: any[] }>("/admin/audit/verify")).devices); } catch (e: any) { setErr(e.message); } }

  return (
    <>
      <PageHead title="Activity records">
        <select className="input" value={uid} onChange={(e) => setUid(e.target.value)} aria-label="Filter by person">
          <option value="">Everyone</option>{(users.data?.users ?? []).map((u) => <option key={u.uid} value={u.uid}>{u.name}</option>)}
        </select>
        <button className="btn" onClick={verify}>Check every chain</button>
      </PageHead>
      <p className="muted" style={{ maxWidth: "70ch", marginTop: -6 }}>Each phone keeps a record of who messaged whom and when, with a fingerprint of each message and never its text. Every entry is linked to the one before it, so editing any entry breaks the chain after it.</p>
      <ErrorLine msg={audit.error || err} />

      {chains && (
        <div className="panel" style={{ padding: 16, marginBottom: 16 }}>
          <h2>Chain check</h2>
          {chains.length === 0 ? <p className="muted">No records uploaded yet.</p> : chains.map((c) => {
            const bad = new Set<number>(c.broken_at);
            const first = c.broken_at[0] ?? Infinity;
            return (
              <div key={c.device_id} style={{ marginTop: 10 }}>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}><b>{nameOf[c.device_id] ?? c.device_id}</b>{c.ok ? <Badge tone="ok">Intact</Badge> : <Badge tone="bad">Broken at entry {c.broken_at[0]}</Badge>}<span className="muted small">{c.entries} entries</span></div>
                <div className="chain" aria-label={`${c.entries} entries`}>
                  {Array.from({ length: Math.min(c.entries, 90) }, (_, i) => <span key={i} title={`entry ${i + 1}`} className={`link ${bad.has(i + 1) ? "bad" : i + 1 > first ? "after-bad" : ""}`} />)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="panel scroll-x">
        {(audit.data?.entries ?? []).length === 0 ? <Empty>No records yet. Phones upload them the next time they are online.</Empty> : (
          <table>
            <thead><tr><th>#</th><th>Phone</th><th>Direction</th><th>From</th><th>To</th><th>Kind</th><th>Message fingerprint</th><th>Chain</th></tr></thead>
            <tbody>{audit.data!.entries.map((e) => (
              <tr key={e.id}><td className="mono">{e.seq}</td><td>{nameOf[e.device_id] ?? e.device_id}</td><td>{e.dir === "out" ? "Sent" : "Received"}</td>
                <td className="mono">{e.sender}</td><td className="mono">{e.recipient}</td><td>{e.kind}</td><td className="mono">{e.msg_hash.slice(0, 14)}…</td>
                <td>{e.chain_ok ? <Badge tone="ok">ok</Badge> : <Badge tone="bad">broken</Badge>}</td></tr>
            ))}</tbody>
          </table>
        )}
      </div>
      <p className="muted small" style={{ marginTop: 10 }}>Looking up one person's records is written to the admin log.</p>
    </>
  );
}
