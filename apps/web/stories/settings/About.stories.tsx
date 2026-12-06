import type { Meta, StoryObj } from "@storybook/react-vite";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Settings/About",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["pages/SettingsPage.tsx"] } },
} satisfies Meta;
export default meta;

/** Settings › About, as the workspace's owner sees it. */
export const About: StoryObj = { ...screen(`/org/${ORG_ID}/settings/about`), tags: ["long-text"] };
