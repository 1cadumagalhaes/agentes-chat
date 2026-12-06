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

const APPROVALS = `/org/${ORG_ID}/approvals?open=ap-merge`;
const page = () => within(document.body);

/** The request's details (the old approvals address opens them in the inbox), then the ⋯ beside Refuse and Approve. */
const openMore = async () => {
  const details = await dialogOpen();
  await userEvent.click(await within(details).findByRole("button", { name: "More options" }, { timeout: 5000 }));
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
