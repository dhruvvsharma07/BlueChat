import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" lets the built dashboard be served from any path, e.g. FastAPI mounts it at /console.
export default defineConfig({ plugins: [react()], base: "./", server: { port: 5174, host: true } });
