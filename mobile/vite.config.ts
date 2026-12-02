import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  server: { host: true, port: 5173 },
  build: { target: "es2020", chunkSizeWarningLimit: 6000 },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
});
