import { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { call, getBase, getToken, setBase, setToken, useLoad } from "./api";
import { ErrorLine } from "./ui";
import { Situation } from "./pages/Situation";
import { People } from "./pages/People";
import { Reports } from "./pages/Reports";
import { Records } from "./pages/Records";
import { SosMap } from "./pages/SosMap";
import { Alerts } from "./pages/Alerts";
import { AdminLog } from "./pages/AdminLog";

function Login({ onDone }: { onDone: () => void }) {
  const [user, setUser] = useState("admin");
  const [pass, setPass] = useState("");
  const [server, setServer] = useState(getBase());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    try { setBase(server); const r = await call<{ token: string }>("/admin/login", { username: user, password: pass }); setToken(r.token); onDone(); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <div className="login"><form className="login-card" onSubmit={go}>
      <div className="logo">Blue<span>Chat</span></div>
      <p className="muted" style={{ margin: "4px 0 20px" }}>Control room sign-in</p>
      <div className="field"><label htmlFor="u">Username</label><input id="u" className="input" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" /></div>
      <div className="field"><label htmlFor="p">Password</label><input id="p" className="input" type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" /></div>
      <div className="field"><label htmlFor="s">Server address</label><input id="s" className="input" value={server} onChange={(e) => setServer(e.target.value)} /></div>
      <ErrorLine msg={err} />
      <button className="btn" style={{ width: "100%" }} disabled={busy || !pass}>{busy ? "Signing in" : "Sign in"}</button>
    </form></div>
  );
}

function Shell({ signOut }: { signOut: () => void }) {
  const stats = useLoad<any>("/admin/stats", 4000);
  const s = stats.data;
  const items: [string, string, number?][] = [
    ["/situation", "Situation"], ["/sos", "SOS and map", s?.open_sos], ["/reports", "Reports", s?.open_reports],
    ["/people", "People"], ["/records", "Activity records", s?.broken_chains], ["/alerts", "Alerts and deliveries"], ["/log", "Admin log"],
  ];
  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="logo">Blue<span>Chat</span></div>
        <div className="logo-sub">Control room</div>
        {items.map(([to, label, n]) => (
          <NavLink key={to} to={to} className={({ isActive }) => `nav ${isActive ? "active" : ""}`}>{label}{n ? <span className="count">{n}</span> : null}</NavLink>
        ))}
        <div className="rail-foot">Signed in as admin<br /><button className="linklike" onClick={signOut}>Sign out</button></div>
      </nav>
      <main className="main">
        <Routes>
          <Route path="/situation" element={<Situation />} />
          <Route path="/sos" element={<SosMap />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/people" element={<People />} />
          <Route path="/records" element={<Records />} />
          <Route path="/alerts" element={<Alerts />} />
          <Route path="/log" element={<AdminLog />} />
          <Route path="*" element={<Navigate to="/situation" replace />} />
        </Routes>
      </main>
    </div>
  );
}

export function App() {
  const [signedIn, setSignedIn] = useState(Boolean(getToken()));
  useEffect(() => { const f = () => setSignedIn(false); window.addEventListener("bluechat-signout", f); return () => window.removeEventListener("bluechat-signout", f); }, []);
  return signedIn ? <Shell signOut={() => { setToken(null); setSignedIn(false); }} /> : <Login onDone={() => setSignedIn(true)} />;
}
