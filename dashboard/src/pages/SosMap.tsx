import L from "leaflet";
import { useEffect, useRef, useState } from "react";
import { call, useLoad } from "../api";
import { Badge, Empty, ErrorLine, PageHead, when } from "../ui";

const pinClass = (e: any) => (e.state === "resolved" ? "resolved" : e.type === "status" ? e.detail : "sos");
const label = (e: any) => (e.type === "sos" ? "SOS" : e.type === "status" ? (e.detail === "safe" ? "Safe" : e.detail === "injured" ? "Injured" : "Needs help") : "Alert");

export function SosMap() {
  const { data, error, reload } = useLoad<{ events: any[] }>("/admin/events", 3000);
  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>();
  const layer = useRef<L.LayerGroup>();
  const [sel, setSel] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const events = (data?.events ?? []).filter((e) => e.type !== "alert");

  useEffect(() => {
    if (!mapEl.current || map.current) return;
    map.current = L.map(mapEl.current, { zoomControl: true }).setView([22.5, 80], 4);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap contributors" }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current?.remove(); map.current = undefined; };
  }, []);

  useEffect(() => {
    if (!layer.current || !map.current) return;
    layer.current.clearLayers();
    const pts: L.LatLngTuple[] = [];
    for (const e of events) {
      if (e.lat == null || e.lon == null) continue;
      pts.push([e.lat, e.lon]);
      L.marker([e.lat, e.lon], { icon: L.divIcon({ className: "", html: `<div class="pin ${pinClass(e)}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] }) })
        .bindPopup(`<b>${escapeHtml(e.name)}</b><br>${label(e)}${e.text ? ": " + escapeHtml(e.text) : ""}`).on("click", () => setSel(e.id)).addTo(layer.current!);
    }
    if (pts.length && sel === null) map.current.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 14 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  function focus(e: any) { setSel(e.id); if (e.lat != null) map.current?.setView([e.lat, e.lon], 15); }
  async function setState(id: number, state: string) { setErr(""); try { await call(`/admin/events/${id}/state`, { state }); reload(); } catch (x: any) { setErr(x.message); } }

  return (
    <>
      <PageHead title="SOS and map" />
      <ErrorLine msg={error || err} />
      <div ref={mapEl} className="map" aria-label="Map of SOS signals and check-ins" />
      <div className="legend"><span><i style={{ background: "var(--flare)" }} />SOS or needs help</span><span><i style={{ background: "var(--gold)" }} />Injured</span><span><i style={{ background: "var(--ok)" }} />Safe</span><span><i style={{ background: "#8fa3b8" }} />Resolved</span></div>
      <h2 className="sec">Signals</h2>
      <div className="panel scroll-x">
        {events.length === 0 ? <Empty>No signals yet. They appear here when any phone with internet uploads one it received.</Empty> : (
          <table>
            <thead><tr><th>Type</th><th>Who</th><th>Message</th><th>Position</th><th>Received</th><th>State</th><th /></tr></thead>
            <tbody>{events.map((e) => (
              <tr key={e.id} className={`clickable ${sel === e.id ? "sel" : ""}`} onClick={() => focus(e)}>
                <td><Badge tone={e.type === "sos" || e.detail === "need_help" ? "bad" : e.detail === "injured" ? "warn" : "ok"}>{label(e)}</Badge></td>
                <td><b>{e.name}</b>{e.tier >= 2 && <> <Badge tone="official">Official</Badge></>}</td>
                <td>{e.text || <span className="muted">No text</span>}</td>
                <td className="mono">{e.lat != null ? `${e.lat.toFixed(4)}, ${e.lon.toFixed(4)}` : "none"}</td>
                <td>{when(e.received_at)}</td>
                <td>{e.state}</td>
                <td onClick={(x) => x.stopPropagation()} style={{ whiteSpace: "nowrap" }}>
                  {e.state === "new" && <button className="btn secondary small" onClick={() => setState(e.id, "acknowledged")}>Acknowledge</button>}{" "}
                  {e.state !== "resolved" && <button className="btn small" onClick={() => setState(e.id, "resolved")}>Resolve</button>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}

function escapeHtml(s: string) { return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)); }
