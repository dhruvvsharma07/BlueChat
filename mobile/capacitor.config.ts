import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "in.bluechat.app",
  appName: "BlueChat",
  webDir: "dist",
  // http scheme so the app can talk to a laptop server on the same Wi-Fi/hotspot (http://192.168.x.x:8000).
  // For a public https server you can remove this block.
  server: { androidScheme: "http", cleartext: true },
  android: { allowMixedContent: true },
};

export default config;
