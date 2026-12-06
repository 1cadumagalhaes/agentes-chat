import type { Meta, StoryObj } from "@storybook/react-vite";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Settings/Storage",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["pages/SettingsPage.tsx"] } },
} satisfies Meta;
export default meta;

/** Settings › Storage, as the workspace's owner sees it. */
export const Storage: StoryObj = { ...screen(`/org/${ORG_ID}/settings/storage`), tags: ["long-text"] };
