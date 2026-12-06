import type { Meta, StoryObj } from "@storybook/react-vite";
import { desktopWindow } from "./window";

// The tray popover (`src/windows/Popover.tsx`): 380 wide and as tall as what it holds, its window the same size on
// every screen, so it is pictured on a desktop only.
const meta = {
  title: "Desktop/Popover",
  tags: ["fixed-size"],
  parameters: { layout: "fullscreen", covers: ["window/popover"] },
} satisfies Meta;
export default meta;

/** A server on Tailscale, two workspaces' agents at work here, a folder request and this Mac's permissions off. */
export const NeedsYou: StoryObj = {
  ...desktopWindow("window=popover&scenario=selfhost", { covers: ["popover/needs"] }),
  tags: ["long-text"],
};

export const AllSet: StoryObj = desktopWindow("window=popover&scenario=selfhost&mac=ready&requests=0", {
  covers: ["popover/allSet"],
});

export const Paused: StoryObj = desktopWindow("window=popover&scenario=selfhost&mac=ready&requests=0&paused=1", {
  covers: ["popover/paused"],
});

export const Offline: StoryObj = desktopWindow("window=popover&scenario=selfhost&mac=ready&requests=0&offline=1", {
  covers: ["popover/offline"],
});

/** An agent's work waits on Full Disk Access. */
export const PermissionWaits: StoryObj = desktopWindow(
  "window=popover&scenario=selfhost&mac=ready&requests=0&ask=disk",
);

/** Signed in to agentes.chat, nothing on this computer used yet. */
export const NothingUsedYet: StoryObj = desktopWindow("window=popover&scenario=cloud&mac=ready");

/** No server chosen yet. */
export const FirstRun: StoryObj = desktopWindow("window=popover&scenario=first");

export const ServerHere: StoryObj = desktopWindow("window=popover&scenario=here&mac=ready&requests=0");

export const ServerHereStarting: StoryObj = desktopWindow(
  "window=popover&scenario=here&mac=ready&requests=0&phase=starting",
);

export const ServerHereUpdating: StoryObj = desktopWindow(
  "window=popover&scenario=here&mac=ready&requests=0&phase=updating",
);

export const ServerHereStopped: StoryObj = desktopWindow(
  "window=popover&scenario=here&mac=ready&requests=0&phase=stopped",
);

export const ServerHereFailing: StoryObj = desktopWindow(
  "window=popover&scenario=here&mac=ready&requests=0&phase=failing",
);

/** People reach the server here through Tailscale, whose admin hasn't allowed HTTPS yet. */
export const ReachWaitsForApproval: StoryObj = desktopWindow(
  "window=popover&scenario=here&mac=ready&requests=0&reach=1&health=approve",
);

export const BackupFailed: StoryObj = desktopWindow("window=popover&scenario=here&mac=ready&requests=0&backup=failed");
