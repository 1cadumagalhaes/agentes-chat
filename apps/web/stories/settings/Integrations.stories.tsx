import type { Meta, StoryObj } from "@storybook/react-vite";
import { ORG_ID } from "../app";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Integrations",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["pages/SettingsPage.tsx"] } },
} satisfies Meta;
export default meta;

/**
 * Settings › Integrations, as the workspace's owner sees it. The server's public address is set: the catalog is served
 * on a random local port, which the addresses would show otherwise.
 */
export const Integrations: StoryObj = {
  ...settingsScreen(`/org/${ORG_ID}/settings/integrations`, {
    state: { authConfig: { publicUrl: "https://agentes.example.com" } },
  }),
  tags: ["long-text"],
};
