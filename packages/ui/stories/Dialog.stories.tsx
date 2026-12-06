import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Button } from "../src/components/Button";
import { Dialog, DialogBody, DialogFooter } from "../src/components/Dialog";
import { Field, Input } from "../src/components/Field";

const footer = (
  <DialogFooter>
    <Button>Cancel</Button>
    <Button variant="primary">Save</Button>
  </DialogFooter>
);

const meta = {
  title: "Kit/Overlays/Dialog",
  component: Dialog,
  subcomponents: { DialogBody, DialogFooter },
  parameters: { layout: "fullscreen" },
  args: {
    open: true,
    onOpenChange: fn(),
    title: "Monthly budget",
    description: "Ada stops and tells you when the month's budget runs out.",
    children: (
      <>
        <DialogBody>
          <Field label="Limit (US$)">
            <Input defaultValue="40" />
          </Field>
        </DialogBody>
        {footer}
      </>
    ),
  },
} satisfies Meta<typeof Dialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};
export const Small: Story = { args: { size: "sm" } };
export const Medium: Story = { args: { size: "md" } };
export const Large: Story = { args: { size: "lg" } };
export const Full: Story = { args: { size: "full" } };
export const FooterNote: Story = {
  name: "Footer with a note",
  args: {
    children: (
      <DialogFooter note="Saved as a draft">
        <Button variant="primary">Publish</Button>
      </DialogFooter>
    ),
  },
};
export const LongTitle: Story = {
  name: "Long title",
  args: {
    title: "Connect the shared mailbox of the Acme support team to Atlas, Ada and Lodi at the same time",
  },
};
export const LongBody: Story = {
  name: "Long body",
  args: {
    children: (
      <>
        <DialogBody>
          {Array.from({ length: 40 }, (_, i) => `Line ${i + 1}: Walter and João read this first.`).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </DialogBody>
        {footer}
      </>
    ),
  },
};
