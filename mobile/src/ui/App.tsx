import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { imageGuard } from "../core/imageGuard";
import { useNode } from "./hooks";
import { Icon } from "./icons";
import { ToastContext } from "./parts";
import { Onboarding } from "./Onboarding";
import { ChatList, ChatView } from "./Chats";
import { SosScreen } from "./Sos";
import { AlertsScreen } from "./Alerts";
import { MeScreen } from "./Me";

type Tab = "chats" | "sos" | "alerts" | "me";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "chats", label: "Chats", icon: "chat" },
  { id: "sos", label: "SOS", icon: "sos" },
  { id: "alerts", label: "Alerts", icon: "bell" },
  { id: "me", label: "Me", icon: "user" },
];

export function App({ devLabel }: { devLabel: string | null }) {
  const node = useNode();
  const [tab, setTab] = useState<Tab>("chats");
  const [thread, setThread] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const notify = useCallback((m: string) => { setToast(m); clearTimeout(timer.current); timer.current = setTimeout(() => setToast(""), 3200); }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Load the photo checker quietly a few seconds after start, so the first photo shows quickly.
  const signedIn = Boolean(node.session);
  useEffect(() => { if (!signedIn) return; const t = setTimeout(() => void imageGuard.warmUp(), 6000); return () => clearTimeout(t); }, [signedIn]);

  if (!node.session) return <Onboarding />;

  const me = node.session.uid;
  const peers = node.connectedCount();
  const sosNear = Object.values(node.state.beacons).some((b) => b.uid !== me && node.nowSec() - b.seenAt < 600);

  return (
    <ToastContext.Provider value={notify}>
      {thread ? <ChatView thread={thread} back={() => setThread(null)} /> : (
        <div className="app">
          <header className="topbar">
            <div className="brand">Blue<span>Chat</span></div>
            <div className="pills">
              {devLabel && !Capacitor.isNativePlatform() && <span className="pill devtag">tab {devLabel}</span>}
              <span className={`pill ${peers > 0 ? "on" : ""}`}><i /> {peers === 0 ? "No phones near" : peers === 1 ? "1 phone near" : `${peers} phones near`}</span>
              <span className={`pill ${node.online ? "on" : "warn"}`}><i /> {node.online ? "Internet on" : "Internet off"}</span>
            </div>
          </header>
          {tab === "chats" && <ChatList open={setThread} />}
          {tab === "sos" && <SosScreen />}
          {tab === "alerts" && <AlertsScreen />}
          {tab === "me" && <MeScreen />}
          <nav className="tabbar" aria-label="Main">
            {TABS.map((t) => (
              <button key={t.id} className={`tab ${t.id === "sos" ? "sos" : ""}`} aria-current={tab === t.id ? "page" : undefined} onClick={() => setTab(t.id)}>
                <Icon name={t.icon} />{t.label}
                {t.id === "sos" && sosNear && tab !== "sos" && <span className="dot" aria-label="SOS signal nearby" />}
              </button>
            ))}
          </nav>
        </div>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </ToastContext.Provider>
  );
}
