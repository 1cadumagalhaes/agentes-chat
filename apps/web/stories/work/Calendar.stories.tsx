import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { meWithRole } from "../../test/fake-api";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/Calendar",
  parameters: {
    covers: { route: "/org/$orgId/calendar", files: ["pages/CalendarPage.tsx", "components/calendar/EventDialog.tsx"] },
  },
} satisfies Meta;
export default meta;

const path = `/org/${ORG_ID}/calendar`;
const page = () => within(document.body);

/** The week, with an agent's proposal in range. */
export const Week: StoryObj = screen(path);

/** A day with nothing on it. */
export const QuietDay: StoryObj = screen(`${path}?day=2027-03-03`);

export const MemberWithoutExtraRights: StoryObj = screen(path, {
  state: (s) => {
    meWithRole(s, []);
    return s;
  },
});

export const NewEventDialog: StoryObj = screen(path, {
  play: async () => {
    const [button] = await page().findAllByRole("button", { name: "New event" }, { timeout: 5000 });
    await userEvent.click(button as HTMLElement);
    await expect(await page().findByRole("dialog", {}, { timeout: 5000 })).toBeVisible();
  },
});

export const EventDialog: StoryObj = screen(path, {
  play: async () => {
    const [event] = await page().findAllByText("Daily de produto", {}, { timeout: 5000 });
    await userEvent.click(event as HTMLElement);
    await expect(await page().findByRole("dialog", {}, { timeout: 5000 })).toBeVisible();
  },
});
