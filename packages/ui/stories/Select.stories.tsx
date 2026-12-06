import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { Select } from "../src/components/Select";

const meta = {
  title: "Kit/Forms/Select",
  component: Select,
  parameters: { layout: "padded" },
  args: {
    value: "member",
    onValueChange: fn(),
    "aria-label": "Role",
    options: [
      { value: "owner", label: "Owner", description: "Everything, billing included" },
      { value: "admin", label: "Admin", description: "People, agents and settings" },
      { value: "member", label: "Member" },
      { value: "guest", label: "Guest", disabled: true, hint: "Not on this plan" },
    ],
  },
  decorators: [
    (Story) => (
      <div style={{ width: 280, minHeight: 320 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};
export const Placeholder: Story = { args: { value: undefined, placeholder: "Choose a role" } };
export const Small: Story = { args: { size: "sm" } };
export const Disabled: Story = { args: { disabled: true } };
export const Open: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("combobox"));
    await expect(await within(document.body).findByRole("listbox")).toBeVisible();
  },
};
