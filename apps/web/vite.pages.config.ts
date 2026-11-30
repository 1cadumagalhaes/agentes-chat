import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import app from "./vite.config";

/**
 * The phone app's own pages, built after the web app into the same `dist` (`bun run build`): `screen.html`, the agent's
 * screen (ADR 0098), and `terminal.html`, a code session's terminal (ADR 0215), each a small page that runs only its
 * own code. A build of their own: in the web app's they would share its first-load files (vite.config.ts), which hold
 * the whole app's start.
 */
export default defineConfig({
  plugins: [react()],
  resolve: app.resolve,
  build: {
    outDir: "dist",
    // The web app's build is already there.
    emptyOutDir: false,
    sourcemap: true,
    rolldownOptions: {
      input: {
        screen: fileURLToPath(new URL("./screen.html", import.meta.url)),
        terminal: fileURLToPath(new URL("./terminal.html", import.meta.url)),
      },
    },
  },
});
