import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { CloseButton } from "../src/components/CloseButton";

const meta = {
  title: "Kit/Actions/CloseButton",
  component: CloseButton,
  parameters: { layout: "centered" },
  args: { onClick: fn() },
} satisfies Meta<typeof CloseButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Named: Story = { args: { label: "Close the details" } };
export const Glass: Story = {
  render: (args) => (
    <div style={{ padding: 24, background: "linear-gradient(135deg, #3b6fd8, #8a4fd0)" }}>
      <CloseButton {...args} />
    </div>
  ),
  args: { glass: true },
};
export const Disabled: Story = { args: { disabled: true } };
