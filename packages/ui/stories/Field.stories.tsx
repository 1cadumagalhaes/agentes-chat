import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../src/components/Button";
import { Field, Input, Textarea, type TextLimit } from "../src/components/Field";

const meta = {
  title: "Kit/Forms/Field",
  component: Field,
  subcomponents: { Input, Textarea },
  args: { label: "Workspace name", children: <Input defaultValue="Acme" /> },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 420 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Field>;

export default meta;
type Story = StoryObj<typeof meta>;

const limit: TextLimit = {
  max: 120,
  locale: "en",
  over: (length) => `${length} of 120 characters: shorten it to send.`,
};

export const Default: Story = {};
export const Empty: Story = { args: { children: <Input placeholder="Acme" /> } };
export const Example: Story = {
  args: {
    label: "Webhook address",
    example: "e.g. https://example.com/webhook",
    children: <Input placeholder="https://" />,
  },
};
export const Invalid: Story = {
  args: {
    label: "Email",
    error: "This address has no @: write it as walter@example.com.",
    children: <Input defaultValue="walter.example.com" />,
  },
};
export const WithHint: Story = {
  name: "With hint",
  args: {
    hint: { name: "About the workspace name", text: "People see it in invitations and in the sidebar." },
  },
};
export const LabelAside: Story = {
  name: "Label aside",
  args: {
    label: "Password",
    labelAside: <Button variant="link">Forgot it?</Button>,
    children: <Input type="password" defaultValue="correct horse" />,
  },
};
export const Disabled: Story = { args: { children: <Input defaultValue="Acme" disabled /> } };
export const NearLimit: Story = {
  name: "Near the limit",
  args: { label: "Description", children: <Textarea readOnly value={"A".repeat(112)} limit={limit} /> },
};
export const OverLimit: Story = {
  name: "Over the limit",
  args: { label: "Description", children: <Textarea readOnly value={"A".repeat(134)} limit={limit} /> },
};
export const LongValue: Story = {
  name: "Long value",
  args: { children: <Input defaultValue="averyveryverylongworkspacenamewithnospacesatallthatneverbreaksanywhere" /> },
};
