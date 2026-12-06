import type { Meta, StoryObj } from "@storybook/react-vite";
import { meWithRole } from "../../test/fake-api";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Settings/Connectors",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["pages/SettingsPage.tsx"] } },
} satisfies Meta;
export default meta;

/** Settings › Connectors, as the workspace's owner sees it. */
export const Connectors: StoryObj = { ...screen(`/org/${ORG_ID}/settings/connectors`), tags: ["long-text"] };

/** The same section for a member with no extra permissions. */
export const Member: StoryObj = screen(`/org/${ORG_ID}/settings/connectors`, {
  state: (s) => {
    meWithRole(s, []);
    return s;
  },
});
