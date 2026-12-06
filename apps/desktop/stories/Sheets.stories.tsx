import type { Meta, StoryObj } from "@storybook/react-vite";
import type { LayerRoute } from "../src/host/types";
import { desktopWindow, routeAt, type WindowOptions } from "./window";

// The app layer's sheets (`src/layer/sheets`): a card over the site in the main window, on a Mac whose agents work for
// two workspaces of a server on Tailscale.
const meta = {
  title: "Desktop/Sheets",
  tags: ["fixed-size"],
  parameters: { layout: "fullscreen", covers: ["window/app"] },
} satisfies Meta;
export default meta;

const SERVER = "https://agentes.tail1234.ts.net";
const sheet = (route: LayerRoute, more = "", options: WindowOptions = {}) =>
  desktopWindow(`window=app&scenario=selfhost&requests=0${more}&${routeAt(route)}`, options);

/** A workspace that lets this computer in: ready to pair. */
export const Ready: StoryObj = sheet(
  { screen: "pairOffer", target: { server: SERVER, orgId: "o-norte", name: "Estúdio Norte", logo: null } },
  "&mac=ready",
  { covers: ["layer/pairOffer"] },
);

/** Prepare this Mac: its permissions, one by one. */
export const Prepare: StoryObj = {
  ...sheet({ screen: "prepare", org: "Acme", server: SERVER }, "", { covers: ["layer/prepare"] }),
  tags: ["long-text"],
};

/** A pair link from a person of the workspace. */
export const PairLink: StoryObj = sheet({ screen: "pairLink", server: SERVER, code: "ABCDEFGH" }, "&mac=ready", {
  covers: ["layer/pairLink"],
});

export const PairLinkExpired: StoryObj = sheet({ screen: "pairLink", server: SERVER, code: "ZZZZZZZZ" }, "&mac=ready");

export const Iphone: StoryObj = sheet({ screen: "iphone" }, "&mac=ready", { covers: ["layer/iphone"] });

/** An agent's work waits on Full Disk Access. */
export const PermissionAsk: StoryObj = sheet({ screen: "permissionAsk" }, "&mac=ready&ask=disk", {
  covers: ["layer/permissionAsk"],
});
