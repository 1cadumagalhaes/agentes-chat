import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { meWithRole } from "../../test/fake-api";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Settings/Notifications",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["pages/SettingsPage.tsx"] } },
} satisfies Meta;
export default meta;

/** Settings › Notifications, as the workspace's owner sees it. */
export const Notifications: StoryObj = { ...screen(`/org/${ORG_ID}/settings/notifications`), tags: ["long-text"] };

/** The same section for a member with no extra permissions. */
export const Member: StoryObj = screen(`/org/${ORG_ID}/settings/notifications`, {
  state: (s) => {
    meWithRole(s, []);
    return s;
  },
});

/** The outside chat app's link dialog, opened by the page's search parameter. */
export const LinkDialog: StoryObj = screen(`/org/${ORG_ID}/settings/notifications?link=1`, {
  play: async () => {
    await expect(await within(document.body).findByRole("dialog", {}, { timeout: 5000 })).toBeVisible();
  },
});
