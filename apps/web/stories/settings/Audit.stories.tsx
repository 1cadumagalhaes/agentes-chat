import type { Meta, StoryObj } from "@storybook/react-vite";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Settings/Audit",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["pages/SettingsPage.tsx"] } },
} satisfies Meta;
export default meta;

/** Settings › Audit, as the workspace's owner sees it. */
export const Audit: StoryObj = { ...screen(`/org/${ORG_ID}/settings/audit`), tags: ["long-text"] };
