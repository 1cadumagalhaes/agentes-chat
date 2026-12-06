import { holdSkies } from "@agenteschat/ui";
import type { i18n as I18n } from "i18next";
import { applyDesktopDevice, type ThisDeviceHealth, type ThisMacStatus } from "@/lib/desktop";
import type { DesktopServerWorkspaces } from "@/lib/workspaces";

/**
 * The web app inside the desktop app's main window (`screen(path, { desktop })`): what the window tells the page, and
 * what the app answers it, as `apps/desktop/src-tauri/src/main_window.rs` does.
 */
export type DesktopApp = {
  /** The system the app runs on. Mac when not said. */
  platform?: "mac" | "windows" | "linux";
  /** "cpu": a window painted in software (Linux's WebKitGTK without its graphics card path). */
  renderer?: "gpu" | "cpu";
  /** The window in full screen (`fit_page`): no room kept for a Mac's window buttons. */
  fullscreen?: boolean;
  /** `this_mac` `status`: which of this server's workspaces this computer works for. Not paired, agents allowed. */
  status?: Partial<ThisMacStatus>;
  /** `this_mac` `thisMacHealth`: nothing needs the person, the server elsewhere. */
  health?: ThisDeviceHealth;
  /** `this_mac` `workspaces`: the other servers' workspaces the app reads. None. */
  workspaces?: DesktopServerWorkspaces[];
};

type Window = typeof window & { __agentesDesktop?: unknown; __TAURI_INTERNALS__?: unknown };

/**
 * The page as the desktop app opens it, or as a browser does with no `app`: what `main_window.rs` sets before the page
 * starts (`initialization_script`) and tells it after (`fit_page`), and what `main.tsx` does with it. Storybook keeps
 * one page across stories, so a story without the app takes all of it away again.
 */
export function openInDesktopApp(app: DesktopApp | undefined, i18n: I18n) {
  const w = window as Window;
  const root = document.documentElement;
  delete w.__agentesDesktop;
  delete w.__TAURI_INTERNALS__;
  for (const name of ["data-desktop", "data-desktop-renderer", "data-fullscreen"]) root.removeAttribute(name);
  holdSkies(false);
  if (!app) return;
  const platform = app.platform ?? "mac";
  const renderer = app.renderer ?? (platform === "linux" ? "cpu" : "gpu");
  // Today's app says every feature it has.
  w.__agentesDesktop = Object.freeze({
    version: "1.4.0",
    platform,
    servers: true,
    files: true,
    connectorReturn: true,
    signedInLink: true,
    workspaces: true,
    appIcon: true,
    settings: 1,
    renderer,
    system: null,
    osVersion: platform === "mac" ? "15.1" : null,
    arch: "aarch64",
  });
  w.__TAURI_INTERNALS__ = { invoke: (cmd: string, args: Record<string, unknown>) => answer(app, cmd, args) };
  root.dataset.desktop = platform;
  root.dataset.desktopRenderer = renderer;
  if (renderer === "cpu") holdSkies();
  root.toggleAttribute("data-fullscreen", app.fullscreen === true);
  applyDesktopDevice(i18n, platform);
}

/** The app's side of the two commands the page may call. Anything else it refuses, as an app without it would. */
async function answer(app: DesktopApp, cmd: string, args: Record<string, unknown>): Promise<unknown> {
  if (cmd === "page_ready") return undefined;
  if (cmd !== "this_mac") throw new Error(`${cmd}: not a command of the app`);
  const kind = (args.request as { kind?: string } | undefined)?.kind;
  if (kind === "status") return { orgs: [], agentsHere: true, local: false, ...app.status };
  if (kind === "thisMacHealth") return app.health ?? { needs: 0, server: false };
  if (kind === "workspaces") return { servers: app.workspaces ?? [] };
  // The badge, the Go menu, notifications, opening the app's own windows: done, nothing to say.
  return {};
}
