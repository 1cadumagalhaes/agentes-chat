import type { Meta, StoryObj } from "@storybook/react-vite";
import { ADA_ID, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/Proposals",
  parameters: { covers: { route: "/org/$orgId/proposals", files: ["pages/ProposalsPage.tsx"] } },
} satisfies Meta;
export default meta;

const path = `/org/${ORG_ID}/proposals`;

export const List: StoryObj = screen(path);

export const OneAgent: StoryObj = screen(`${path}?agent=${ADA_ID}`);

export const Empty: StoryObj = screen(path, { state: { proposals: [] } });
