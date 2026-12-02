import { Fragment, useState } from "react";
import { call, useLoad } from "../api";
import { Badge, Empty, ErrorLine, PageHead, TierBadge, when } from "../ui";

export function People() {
  const [q, setQ] = useState("");
  const { data, error, reload } = useLoad<{ users: any[] }>(`/admin/users?q=${encodeURIComponent(q)}`, 6000);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState("");

  async function act(path: string, body?: unknown) {
    setErr("");
    try { await call(path, body ?? {}); reload(); } catch (e: any) { setErr(e.message); }
  }

  return (
    <>
      <PageHead title="People"><input className="input" placeholder="Search name, ID or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" /></PageHead>
      <ErrorLine msg={error || err} />
      <div className="panel scroll-x">
        {!data ? <Empty>Loading</Empty> : data.users.length === 0 ? <Empty>No one has registered yet. People appear here after they verify their phone number in the app.</Empty> : (
          <table>
            <thead><tr><th>Name</th><th>Level</th><th>Phone</th><th>Status</th><th>Devices</th><th>Actions</th></tr></thead>
            <tbody>
              {data.users.map((u) => (
                <Fragment key={u.uid}>
                  <tr>
                    <td><b>{u.name}</b><div className="mono muted">{u.uid}</div></td>
                    <td>
                      <select className="input" value={u.tier} aria-label={`Level for ${u.name}`} onChange={(e) => act(`/admin/users/${u.uid}/tier`, { tier: Number(e.target.value) })}>
                        <option value={1}>Verified user</option><option value={2}>Official</option>
                      </select>
                      <div style={{ marginTop: 4 }}><TierBadge tier={u.tier} /></div>
                    </td>
                    <td className="mono">{u.phone}</td>
                    <td>{u.status === "active" ? <Badge tone="ok">Active</Badge> : <Badge tone="bad">Suspended</Badge>}</td>
                    <td><button className="btn secondary small" onClick={() => setOpen(open === u.uid ? null : u.uid)}>{u.devices.length} {u.devices.length === 1 ? "device" : "devices"}</button></td>
                    <td>{u.status === "active"
                      ? <button className="btn danger small" onClick={() => { if (confirm(`Suspend ${u.name}? Their phones are blocked from the gateway and other phones reject their messages once they sync.`)) act(`/admin/users/${u.uid}/status`, { status: "suspended", note: "from people page" }); }}>Suspend</button>
                      : <button className="btn secondary small" onClick={() => act(`/admin/users/${u.uid}/status`, { status: "active" })}>Reinstate</button>}</td>
                  </tr>
                  {open === u.uid && (
                    <tr><td colSpan={6} style={{ background: "#f7f9fb" }}>
                      {u.devices.map((d: any) => (
                        <div key={d.id} style={{ display: "flex", gap: 12, alignItems: "center", padding: "4px 0" }}>
                          <span className="mono">{d.id}</span><span>{d.label || "Phone"}</span>
                          {d.status === "active" ? <Badge tone="ok">Active</Badge> : <Badge tone="bad">Revoked</Badge>}
                          <span className="muted small">last seen {when(d.last_seen)}</span>
                          {d.status === "active" && <button className="btn danger small" onClick={() => act(`/admin/devices/${d.id}/revoke`)}>Revoke device</button>}
                        </div>
                      ))}
                    </td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="muted small" style={{ marginTop: 10 }}>Phone numbers are stored only as protected hashes plus a masked display. A level change reaches a phone the next time it connects.</p>
    </>
  );
}
