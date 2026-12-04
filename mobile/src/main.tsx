import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import "@fontsource-variable/archivo/wdth.css";
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "./styles/app.css";
import { MeshNode } from "./core/node";
import { BroadcastRadio, NearbyRadio } from "./core/radio";
import { LocalKV } from "./core/store";
import { NodeContext } from "./ui/hooks";
import { App } from "./ui/App";

// In a browser, ?dev=alice makes each tab a separate pretend phone, and ?hears=bob limits who it can "hear".
const params = new URLSearchParams(location.search);
const native = Capacitor.isNativePlatform();
const dev = native ? null : params.get("dev") || "phone";
const hears = params.get("hears")?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;

const defaultServer =
  import.meta.env.VITE_SERVER_URL ??
  (native
    ? "https://bluechat-kt5o.onrender.com"
    : `${location.protocol}//${location.hostname}:8000`);

const node = new MeshNode({
  radio: native ? new NearbyRadio() : new BroadcastRadio(dev ?? "phone", hears),
  kv: new LocalKV(native ? "bc:" : `bc:${dev}:`),
  defaultServerUrl: defaultServer,
});
if (node.session) void node.start();
window.addEventListener("pagehide", () => node.flush());
window.addEventListener("online", () => node.onNetworkChange());

createRoot(document.getElementById("root")!).render(
  <NodeContext.Provider value={node}><App devLabel={dev} /></NodeContext.Provider>,
);
