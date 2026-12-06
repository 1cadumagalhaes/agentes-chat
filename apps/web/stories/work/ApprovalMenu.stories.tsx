import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { ORG_ID, screen } from "../app";
import { dialogOpen } from "../plays";

const meta = {
  title: "Web/Work/Approval menu",
  parameters: {
    covers: {
      route: "/org/$orgId/approvals",
      files: ["components/ApprovalItem.tsx", "components/ApprovalsLevelDialog.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const APPROVALS = `/org/${ORG_ID}/approvals`;
const page = () => within(document.body);

/** A waiting request's ⋯ (in the main column, not the page's header). */
const openMore = async () => {
  const all = await page().findAllByRole("button", { name: "More options" }, { timeout: 5000 });
  const inList = all.find((b) => b.closest("main") && !b.closest("header") && b.checkVisibility());
  await userEvent.click(inList ?? (all[0] as HTMLElement));
  return page().findByRole("menu", {}, { timeout: 5000 });
};

/** Approve always and Change when it asks, under a waiting request's ⋯. */
export const RequestMenu: StoryObj = screen(APPROVALS, {
  play: async () => {
    await openMore();
  },
});

/** Change when it asks, from the request: the agent's three levels. */
export const ChangeWhenItAsks: StoryObj = screen(APPROVALS, {
  play: async () => {
    const menu = await openMore();
    await userEvent.click(within(menu).getByRole("menuitem", { name: /^Change when it asks/ }));
    await dialogOpen();
  },
});
