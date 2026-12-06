import type { Meta, StoryObj } from "@storybook/react-vite";
import { meWithRole } from "../../test/fake-api";
import { ADA_ID, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/Task manager",
  parameters: {
    covers: {
      route: "/org/$orgId/task-manager",
      files: ["pages/TaskManagerPage.tsx", "components/tasks/TaskPanel.tsx", "components/tasks/TaskBits.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const path = `/org/${ORG_ID}/task-manager`;

export const Overview: StoryObj = screen(path);

/** Narrowed to one agent (`?agent=`). */
export const OneAgent: StoryObj = screen(`${path}?agent=${ADA_ID}`);

export const MemberWithoutExtraRights: StoryObj = screen(path, {
  state: (s) => {
    meWithRole(s, []);
    return s;
  },
});
