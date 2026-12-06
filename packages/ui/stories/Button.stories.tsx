import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Button } from "../src/components/Button";

const meta = {
  title: "Kit/Actions/Button",
  component: Button,
  parameters: { layout: "centered" },
  args: { children: "Save changes", onClick: fn() },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Primary: Story = { args: { variant: "primary" } };
export const Agent: Story = { args: { variant: "agent", children: "Ask Ada" } };
export const Danger: Story = { args: { variant: "danger", children: "Delete channel" } };
export const Ghost: Story = { args: { variant: "ghost", icon: "search", children: "Search" } };
export const Link: Story = { args: { variant: "link", children: "Edit" } };
export const Small: Story = { args: { size: "sm" } };
export const Large: Story = { args: { size: "lg", variant: "primary", children: "Create workspace" } };
export const WithIcon: Story = { name: "With icon", args: { icon: "plus", children: "New channel" } };
export const IconOnly: Story = {
  name: "Icon only",
  args: { icon: "more", iconOnly: true, "aria-label": "More options", children: undefined },
};
export const Keys: Story = { args: { variant: "primary", children: "Send", kbd: ["⌘", "↵"] } };
export const Loading: Story = { args: { variant: "primary", loading: true } };
export const Disabled: Story = { args: { disabled: true } };
export const Block: Story = { parameters: { layout: "padded" }, args: { block: true, variant: "primary" } };
export const LongLabel: Story = {
  name: "Long label",
  render: (args) => (
    <div style={{ width: 200 }}>
      <Button {...args} />
    </div>
  ),
  args: { children: "Invite everyone from the Acme workspace to this channel right now" },
};
