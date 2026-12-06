import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/People/Invite dialog",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["components/invite/InviteDialog.tsx"] } },
} satisfies Meta;
export default meta;

/** Members › Invite people, opened by its owner. */
export const Open: StoryObj = screen(`/org/${ORG_ID}/settings/members`, {
  play: async () => {
    const page = within(document.body);
    const [invite] = await page.findAllByRole("button", { name: "Invite people" }, { timeout: 5000 });
    await userEvent.click(invite as HTMLElement);
    await expect(await page.findByRole("dialog", { name: "Invite to Acme" })).toBeVisible();
  },
});
