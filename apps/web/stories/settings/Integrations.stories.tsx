import type { Meta, StoryObj } from "@storybook/react-vite";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Settings/Integrations",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["pages/SettingsPage.tsx"] } },
} satisfies Meta;
export default meta;

/** Settings › Integrations, as the workspace's owner sees it. */
export const Integrations: StoryObj = { ...screen(`/org/${ORG_ID}/settings/integrations`), tags: ["long-text"] };
