import type { Meta, StoryObj } from "@storybook/react-vite";
import { cover } from "./cover";

// The main window's cover (`cover.html`, `src/cover`): the boot sky while the site loads, and what the person can do
// when it can't. The window may be any size: it is pictured as large as the catalog's desktop window.
const meta = {
  title: "Desktop/Cover",
  // Its own sky in either theme.
  tags: ["fixed-size", "one-theme"],
  parameters: { layout: "fullscreen", covers: ["window/cover"] },
} satisfies Meta;
export default meta;

export const ServerHereStarting: StoryObj = cover("server=here&phase=starting", { covers: ["cover/starting"] });

export const ServerHereUpdating: StoryObj = cover("server=here&phase=updating", { covers: ["cover/migrating"] });

export const ServerHereStopped: StoryObj = cover("server=here&phase=stopped", { covers: ["cover/stopped"] });

export const ServerHereFailing: StoryObj = {
  ...cover("server=here&phase=failing", { covers: ["cover/failing"] }),
  tags: ["long-text"],
};

/** Acme on a Tailscale address while Tailscale is off on this Mac. */
export const PrivateNetworkOff: StoryObj = {
  ...cover("server=private"),
  tags: ["long-text"],
};

export const PrivateNetworkMissing: StoryObj = cover("server=private&tailscale=missing");

/** A Mac with only Tailscale's command-line tool. */
export const PrivateNetworkOffNoApp: StoryObj = cover("server=private&app=0");

/** Several workspaces on that server. */
export const PrivateNetworkSeveralWorkspaces: StoryObj = cover("server=private&org=");

export const PrivateNetworkOnWindows: StoryObj = cover("server=private&platform=windows");

/** A server on the internet that doesn't answer. */
export const Unreachable: StoryObj = cover("server=other");

/** Something other than agentes.chat answers at the server's address. */
export const SomethingElseAnswers: StoryObj = cover("server=other", { net: "notFound" });
