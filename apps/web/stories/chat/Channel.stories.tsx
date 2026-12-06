import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { ENG_ID, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Chat/Channel",
  parameters: { covers: { route: "/org/$orgId/c/$channelId", files: ["pages/ChannelPage.tsx"] } },
} satisfies Meta;
export default meta;

const ENGLISH: Record<string, string> = {
  "m-1": "@ada login has been answering 401 since the 9 o'clock deploy. Can you take a look?",
  "m-2": "Found it: the refresh compares `expires_at` in seconds with milliseconds.",
};

/** #eng as Walter sees it: João asks Ada, Ada answers and asks to merge the fix. */
export const Messages: StoryObj = screen(`/org/${ORG_ID}/c/${ENG_ID}`, {
  state: (state) => {
    for (const channel of state.channels) if (channel.id === ENG_ID) channel.topic = "Code, bugs and deploys";
    for (const message of state.messages) message.body = ENGLISH[message.id] ?? message.body;
    return state;
  },
  play: async () => {
    const [answer] = await within(document.body).findAllByText(/^Found it:/);
    await expect(answer).toBeVisible();
  },
});
