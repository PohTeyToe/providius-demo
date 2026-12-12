import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Static site. data/*.json is imported at build time; data/cases/*.json are split into
// chunks and loaded when a case is opened. No model calls, no keys.
export default defineConfig({
  plugins: [react()],
  base: "/",
  server: { port: 8000, strictPort: true },
  preview: { port: 8000, strictPort: true },
});
