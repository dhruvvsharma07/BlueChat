import type { ReactNode } from "react";

export function Badge({ tone, children }: { tone: "ok" | "official" | "warn" | "bad" | "info" | "muted"; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}
export const TierBadge = ({ tier }: { tier: number }) => tier >= 2 ? <Badge tone="official">Official</Badge> : <Badge tone="ok">Verified</Badge>;

export function when(iso?: string | null): string {
  if (!iso) return "never";
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 45) return "just now";
  if (d < 3600) return `${Math.round(d / 60)} min ago`;
  if (d < 86400) return `${Math.round(d / 3600)} h ago`;
  return new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" }) + " " + new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
export const fullTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : "");

export function Empty({ children }: { children: ReactNode }) { return <div className="empty">{children}</div>; }
export function ErrorLine({ msg }: { msg: string }) { return msg ? <div className="error" role="alert">{msg}</div> : null; }
export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="page-head"><h1>{title}</h1><div className="page-actions">{children}</div></div>;
}
