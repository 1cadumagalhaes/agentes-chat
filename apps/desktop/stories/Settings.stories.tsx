import type { Meta, StoryObj } from "@storybook/react-vite";
import type { LayerSection } from "../src/host/types";
import { desktopWindow, routeAt, type WindowOptions } from "./window";

// Settings › This computer (`src/layer/settings`): the kit's dialog over the site in the main window (a stand-in of
// the site behind it), on a Mac where agentes.chat runs and Acme's agents work.
const meta = {
  title: "Desktop/Settings",
  tags: ["fixed-size"],
  parameters: { layout: "fullscreen", covers: ["window/app", "layer/settings"] },
} satisfies Meta;
export default meta;

const settings = (section: LayerSection, more = "", options: WindowOptions = {}) =>
  desktopWindow(
    `window=app&scenario=here&mac=ready&requests=0${more}&${routeAt({ screen: "settings", section })}`,
    options,
  );

export const Overview: StoryObj = {
  ...settings("overview", "", { covers: ["settings/overview"] }),
  tags: ["long-text"],
};

/** Screen Recording, Full Disk Access and notifications off. */
export const OverviewNeedsYou: StoryObj = desktopWindow(
  `window=app&scenario=here&requests=0&${routeAt({ screen: "settings", section: "overview" })}`,
);

/** Two workspaces' agents work here, on a server elsewhere. */
export const OverviewTwoWorkspaces: StoryObj = desktopWindow(
  `window=app&scenario=selfhost&mac=ready&requests=0&${routeAt({ screen: "settings", section: "overview" })}`,
);

/** The site isn't there (offline): This computer's sections alone, with the line that says so. */
export const OverviewWithoutTheSite: StoryObj = settings("overview", "&site=0");

export const Folders: StoryObj = settings("folders", "", { covers: ["settings/folders"] });

export const Server: StoryObj = {
  ...settings("server", "", { covers: ["settings/server"] }),
  tags: ["long-text"],
};

export const ServerReachOn: StoryObj = settings("server", "&reach=1");

export const ServerFailing: StoryObj = settings("server", "&phase=failing");

export const ServerBackupFailed: StoryObj = settings("server", "&backup=failed");

export const Activity: StoryObj = settings("activity", "", { covers: ["settings/activity"] });

export const AppSettings: StoryObj = settings("app", "", { covers: ["settings/app"] });
