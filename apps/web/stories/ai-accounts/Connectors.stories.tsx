import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/AI accounts/Connectors",
  parameters: {
    covers: {
      route: "/org/$orgId/connectors",
      files: [
        "components/ConnectorStore.tsx",
        "components/ConnectorCatalog.tsx",
        "components/Connectors.tsx",
        "components/ConnectFlow.tsx",
        "components/ConnectedRow.tsx",
        "components/ReconnectPill.tsx",
        "pages/settings-sections.ts",
      ],
    },
  },
} satisfies Meta;
export default meta;

const STORE = `/org/${ORG_ID}/connectors`;
const SETTINGS = `/org/${ORG_ID}/settings/connectors`;

const asMember = (state: FakeState) => {
  if (state.me?.organizations[0]) state.me.organizations[0].role = "member";
  return state;
};

/** The store: featured services, the categories, what is already connected. */
export const Store: StoryObj = screen(STORE, {});

/** Nothing connected yet. */
export const StoreEmpty: StoryObj = screen(STORE, {
  state: (s) => {
    s.connections = [];
    s.scopes = {};
    return s;
  },
});

/** A member who may not manage connectors. */
export const StoreAsMember: StoryObj = screen(STORE, { state: asMember });

/** One service's page, connected: who uses it, what agents can do with it. */
export const ServicePage: StoryObj = screen(`${STORE}?service=github`, {});

/** A service not connected yet: its page offers the connect button. */
export const ServicePageNotConnected: StoryObj = screen(`${STORE}?service=sentry`, {});

/** A connection whose sign-in ended: it asks to be reconnected. */
export const NeedsReconnect: StoryObj = screen(`${STORE}?service=github`, {
  state: (s) => {
    const github = s.connections[0];
    if (github) github.status = "needs_reconnect";
    return s;
  },
});

/** A connection with a name that does not fit. */
export const LongName: StoryObj = {
  ...screen(SETTINGS, {
    state: (s) => {
      const github = s.connections[0];
      if (github)
        github.label = "Engineering repositories for the whole company, including every archived and forked project";
      return s;
    },
  }),
  tags: ["long-text"],
};

/** Settings, Connectors: the team's connections. */
export const SettingsList: StoryObj = screen(SETTINGS, {});

/** Settings, Connectors, with nothing connected. */
export const SettingsEmpty: StoryObj = screen(SETTINGS, {
  state: (s) => {
    s.connections = [];
    s.scopes = {};
    return s;
  },
});

const fromMenu =
  (item: RegExp): StoryObj["play"] =>
  async () => {
    const page = within(document.body);
    const [more] = await page.findAllByRole("button", { name: /^More for / }, { timeout: 5000 });
    await userEvent.click(more as HTMLElement);
    const menu = await page.findByRole("menu", {}, { timeout: 5000 });
    await userEvent.click(within(menu).getByRole("menuitem", { name: item }));
    const dialog = await page.findByRole("dialog", {}, { timeout: 5000 });
    await expect(dialog).toBeVisible();
  };

/** A connection's menu, open. */
export const ConnectionMenu: StoryObj = screen(`${STORE}?service=github`, {
  play: async () => {
    const page = within(document.body);
    const [more] = await page.findAllByRole("button", { name: /^More for / }, { timeout: 5000 });
    await userEvent.click(more as HTMLElement);
    await page.findByRole("menu", {}, { timeout: 5000 });
  },
});

/** Renaming a connection. */
export const Rename: StoryObj = screen(`${STORE}?service=github`, { play: fromMenu(/^Rename/) });

/** Disconnecting a connection asks first. */
export const Disconnect: StoryObj = screen(`${STORE}?service=github`, { play: fromMenu(/^Disconnect/) });

/** Connecting a service from its page: the connect flow. */
export const Connect: StoryObj = screen(`${STORE}?service=sentry`, {
  play: async () => {
    const page = within(document.body);
    const [connect] = await page.findAllByRole("button", { name: /^Connect/ }, { timeout: 5000 });
    await userEvent.click(connect as HTMLElement);
    await page.findByRole("dialog", {}, { timeout: 5000 });
  },
});
