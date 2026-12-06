import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { ADA_ID, ENG_ID, ORG_ID, screen } from "../app";
import { said } from "./said";

const meta = {
  title: "Web/Chat/Threads",
  parameters: {
    covers: {
      route: "/org/$orgId/threads/",
      files: ["pages/ThreadsPage.tsx", "pages/ThreadPage.tsx", "components/threads"],
    },
  },
} satisfies Meta;
export default meta;

/** The threads page of a workspace with none. */
export const ListEmpty: StoryObj = screen(`/org/${ORG_ID}/threads`);

/** João's first message with its replies, in the panel beside #eng. */
export const ThreadPanel: StoryObj = screen(`/org/${ORG_ID}/c/${ENG_ID}?thread=m-1`, {
  state: (s) => {
    s.messages.push(
      said("t-1", { type: "agent", id: ADA_ID }, "The token expires in 15 minutes.", 30, { threadId: "m-1" }),
      said("t-2", { type: "person", id: "u-joao" }, "And the refresh?", 29, { threadId: "m-1" }),
    );
    return s;
  },
  play: async () => {
    await expect(
      await within(document.body).findByRole("complementary", { name: "Thread" }, { timeout: 5000 }),
    ).toBeVisible();
  },
});

const threadLink = {
  layout: "fullscreen",
  covers: { route: "/org/$orgId/threads/$threadId" },
};

/** A channel thread's own link opens it in the panel beside #eng, at its first message. */
export const ThreadLink: StoryObj = {
  ...screen(`/org/${ORG_ID}/threads/m-1`, {
    state: (s) => {
      s.messages.push(
        said("t-1", { type: "agent", id: ADA_ID }, "The token expires in 15 minutes.", 30, { threadId: "m-1" }),
        said("t-2", { type: "person", id: "u-joao" }, "And the refresh?", 29, { threadId: "m-1" }),
      );
      return s;
    },
    play: async () => {
      await expect(
        await within(document.body).findByRole("complementary", { name: "Thread" }, { timeout: 5000 }),
      ).toBeVisible();
    },
  }),
  parameters: threadLink,
};

/** A mission's thread keeps its own page, with the mission on top. */
export const MissionThread: StoryObj = {
  ...screen(`/org/${ORG_ID}/threads/m-1`, {
    prepare: async (api) => {
      await api.missions.create(ORG_ID, {
        agentId: ADA_ID,
        threadId: "m-1",
        title: "Fix the login refresh",
        goal: "Find why login answers 401 after the deploy and fix the token refresh.",
      });
    },
  }),
  parameters: threadLink,
};

/** A link to a thread that is gone, or not this person's to read. */
export const ThreadGone: StoryObj = {
  ...screen(`/org/${ORG_ID}/threads/thread-gone`, {
    play: async () => {
      await within(document.body).findByText("Thread not found", {}, { timeout: 5000 });
    },
  }),
  parameters: threadLink,
};
