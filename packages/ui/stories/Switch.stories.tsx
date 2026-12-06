import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Checkbox, CheckboxPill, Switch } from "../src/components/Checkbox";

const meta = {
  title: "Kit/Forms/Switch",
  component: Switch,
  subcomponents: { Checkbox, CheckboxPill },
  parameters: { layout: "centered" },
  args: { checked: true, onCheckedChange: fn(), "aria-label": "Notify me" },
} satisfies Meta<typeof Switch>;

export default meta;
type Story = StoryObj<typeof meta>;

export const On: Story = {};
export const Off: Story = { args: { checked: false } };
export const Disabled: Story = { args: { disabled: true } };
export const Checkboxes: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <Checkbox checked aria-label="Checked" />
      <Checkbox checked={false} aria-label="Unchecked" />
      <Checkbox checked="indeterminate" aria-label="Some" />
      <Checkbox checked disabled aria-label="Checked, disabled" />
      <Checkbox checked={false} disabled aria-label="Unchecked, disabled" />
    </div>
  ),
};
export const Pills: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 8 }}>
      <CheckboxPill id="pill-ada" checked onCheckedChange={fn()}>
        Ada
      </CheckboxPill>
      <CheckboxPill id="pill-atlas" checked={false} onCheckedChange={fn()}>
        Atlas
      </CheckboxPill>
      <CheckboxPill id="pill-lodi" checked={false} disabled onCheckedChange={fn()}>
        Lodi
      </CheckboxPill>
    </div>
  ),
};
