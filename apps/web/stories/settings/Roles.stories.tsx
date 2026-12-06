import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Settings/Roles",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["pages/SettingsPage.tsx"] } },
} satisfies Meta;
export default meta;

/** Settings › Roles, as the workspace's owner sees it. */
export const Roles: StoryObj = { ...screen(`/org/${ORG_ID}/settings/roles`), tags: ["long-text"] };

/** Create role, opened by the page's own search parameter. */
export const CreateRole: StoryObj = screen(`/org/${ORG_ID}/settings/roles?create=1`, {
  play: async () => {
    const page = within(document.body);
    await expect(await page.findByText("Create role", {}, { timeout: 5000 })).toBeVisible();
  },
});
