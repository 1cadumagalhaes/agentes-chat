import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { Button } from "../src/components/Button";
import { HintLine, InfoHint } from "../src/components/InfoHint";
import { Tip } from "../src/components/Tip";

const meta = {
  title: "Kit/Overlays/InfoHint",
  component: InfoHint,
  subcomponents: { HintLine, Tip },
  parameters: { layout: "centered" },
  args: { name: "About the time zone", children: "Routines, reminders and the calendar follow this time zone." },
  decorators: [
    (Story) => (
      <div style={{ padding: "96px 160px" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof InfoHint>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};
export const Open: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: args.name }));
    await expect(await within(document.body).findByRole("tooltip")).toBeVisible();
  },
};
export const InALine: Story = {
  name: "In a line",
  render: (args) => (
    <HintLine name={args.name} hint={args.children}>
      Time zone
    </HintLine>
  ),
};
export const TipOpen: Story = {
  name: "Tip open",
  render: () => (
    <Tip tip="Sent Oct 14, 13:44 · 1,204 tokens" look="ac-msg__tip" open>
      <span>13:44</span>
    </Tip>
  ),
};
export const TipOnAButton: Story = {
  name: "Tip on a button",
  render: () => (
    <Tip tip="Copies the link to this message" look="ac-msg__tip" button open>
      <Button icon="link" iconOnly aria-label="Copy link" />
    </Tip>
  ),
};
