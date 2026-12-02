import { createContext, useContext, type ReactNode } from "react";
import type { MsgStatus } from "../core/types";
import { Icon } from "./icons";

export const ToastContext = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function TierBadge({ tier }: { tier: number }) {
  return tier >= 2
    ? <span className="badge badge-official"><Icon name="star" /> Official</span>
    : <span className="badge badge-verified"><Icon name="shield" /> Verified</span>;
}

const STEPS = ["This phone", "Nearby phones", "Internet", "Delivered"];
const LEVEL: Record<MsgStatus, number> = { failed: 0, queued: 1, relayed: 2, uploaded: 3, delivered: 4, received: 4 };
export const statusNote: Record<MsgStatus, string> = {
  queued: "Saved on this phone. It goes out as soon as a phone comes into range.",
  relayed: "Passed to nearby phones. They will carry it onward.",
  uploaded: "Reached the internet.",
  delivered: "Delivered.",
  received: "Received.",
  failed: "Could not be delivered.",
};

/** Where a message is right now, drawn as the path it has to travel. */
export function PathTracker({ status, reason }: { status: MsgStatus; reason?: string }) {
  const lvl = LEVEL[status];
  return (
    <div>
      <ol className={`path ${status === "delivered" ? "ok" : ""} ${status === "failed" ? "failed" : ""}`} aria-label={`Message status: ${status}`}>
        {STEPS.map((s, i) => <li key={s} className={i < lvl ? "on" : ""}>{s}</li>)}
      </ol>
      <div className="path-note">{status === "failed" && reason ? reason : statusNote[status]}</div>
    </div>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div className="row"><h2 className="grow">{title}</h2><button className="btn quiet" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><b>{title}</b>{children}</div>;
}
