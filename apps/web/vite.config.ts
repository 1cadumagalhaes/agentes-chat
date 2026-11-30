import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { preloadLocale } from "./vite-locale-preload";
import { preloadRoutes } from "./vite-route-preload";

/**
 * The most a first-load file holds, in bytes of the code going in (before minifying): under the budget of one script
 * (scripts/bundle-budget.ts), and big enough that the start is a handful of files.
 */
const VENDOR_CHUNK_MAX = 1_200_000;
const APP_CHUNK_MAX = 1_200_000;
/** The groups take every first-load module but the page's entry (index.html and main.tsx): its one script. */
const firstLoad = (id: string) => !/[\\/]src[\\/]main\.tsx$|\.html$/.test(id);

// In development the web app runs on Vite (port 5173) and proxies /api,
// including the WebSocket at /api/ws, to the server (port 3000). In
// production the server serves the built files itself (WEB_DIR), so one
// process serves the API, the WebSocket and the app.
// React Compiler: components and hooks are memoized at build time (what doesn't follow the rules of
// React is left as written; `"use no memo"` opts a file out).
export default defineConfig({
  plugins: [
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    preloadLocale(),
    preloadRoutes(),
    // When this build was made, on its pages: a later build's `agentes-oldest-good` (index.html) is compared with it.
    {
      name: "agentes-build",
      transformIndexHtml: () => [
        { tag: "meta", attrs: { name: "agentes-build", content: new Date().toISOString() }, injectTo: "head" },
      ],
    },
  ],
  // One copy of Yjs: it checks its own types with instanceof (live files, ADR 0196).
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    dedupe: ["yjs", "lib0", "y-protocols", "prosemirror-model", "prosemirror-state", "prosemirror-view"],
  },
  server: { port: 5173, proxy: { "/api": { target: "http://localhost:3000", ws: true } } },
  // The phone app's `screen.html` and `terminal.html` are built on their own after this (vite.pages.config.ts).
  build: {
    outDir: "dist",
    sourcemap: true,
    rolldownOptions: {
      input: { main: fileURLToPath(new URL("./index.html", import.meta.url)) },
      output: {
        // What the app runs before its first screen (`$initial`: the entry's static imports) comes in a few files
        // instead of a hundred-odd small ones, each a request, a cache lookup and a module to link, which cost a web
        // view more than the bytes they save. The libraries in files of their own, whose names change only when the
        // libraries do: a deploy of the app leaves them cached. Pages and dialogs loaded later keep the bundler's own
        // split.
        codeSplitting: {
          groups: [
            {
              name: "vendor",
              test: /[\\/]node_modules[\\/]/,
              tags: ["$initial"],
              priority: 2,
              maxSize: VENDOR_CHUNK_MAX,
            },
            { name: "app", test: firstLoad, tags: ["$initial"], priority: 1, maxSize: APP_CHUNK_MAX },
          ],
        },
      },
    },
  },
});
