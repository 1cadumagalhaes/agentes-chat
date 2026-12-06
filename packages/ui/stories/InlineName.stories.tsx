import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { InlineName } from "../src/components/InlineName";

const meta = {
  title: "Kit/Forms/InlineName",
  component: InlineName,
  parameters: { layout: "padded" },
  args: { value: "Quarterly plan", onSave: fn(), onDone: fn(), "aria-label": "Rename" },
  decorators: [
    (Story) => (
      <div style={{ width: 360, fontSize: 20, fontWeight: 600 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof InlineName>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Fit: Story = { name: "Fit to the text", args: { fit: true, value: "Atlas" } };
export const Typing: Story = {
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", { name: "Rename" });
    await userEvent.keyboard("Roadmap for Acme");
    await expect(field).toHaveValue("Roadmap for Acme");
  },
};
export const Saving: Story = {
  args: { onSave: fn(() => new Promise(() => {})) },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", { name: "Rename" });
    await userEvent.keyboard("Roadmap for Acme{Enter}");
    await expect(field).toHaveAttribute("aria-busy", "true");
  },
};
export const LongName: Story = {
  name: "Long name",
  args: {
    value: "A_name_without_any_break_that_is_far_wider_than_the_line_it_sits_on_and_keeps_going",
  },
};
export const LongNameFit: Story = {
  name: "Long name, fit",
  args: {
    fit: true,
    value: "Quarterly planning for the whole Acme team across every region and every product line",
  },
};
