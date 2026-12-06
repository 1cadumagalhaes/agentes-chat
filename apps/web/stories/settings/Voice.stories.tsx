import type { Meta, StoryObj } from "@storybook/react-vite";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Settings/Voice",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["pages/SettingsPage.tsx"] } },
} satisfies Meta;
export default meta;

/** Settings › Voice, as the workspace's owner sees it. */
export const Voice: StoryObj = { ...screen(`/org/${ORG_ID}/settings/voice`), tags: ["long-text"] };
