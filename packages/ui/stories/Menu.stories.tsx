import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { Button } from "../src/components/Button";
import {
  Menu,
  MenuCheckboxItem,
  MenuHeading,
  MenuItem,
  MenuNote,
  MenuSeparator,
  MoreMenu,
} from "../src/components/Menu";

const items = (
  <>
    <MenuHeading>Channel</MenuHeading>
    <MenuItem icon="edit" onSelect={fn()}>
      Rename
    </MenuItem>
    <MenuItem icon="link" onSelect={fn()}>
      Copy link
    </MenuItem>
    <MenuItem icon="members" onSelect={fn()} hint="Everyone">
      Who can post
    </MenuItem>
    <MenuCheckboxItem checked onCheckedChange={fn()}>
      Mute notifications
    </MenuCheckboxItem>
    <MenuItem icon="archive" disabled>
      Archive
    </MenuItem>
    <MenuSeparator />
    <MenuItem icon="trash" danger onSelect={fn()} description="Messages and files go with it.">
      Delete channel
    </MenuItem>
    <MenuNote>Only admins can delete a channel.</MenuNote>
  </>
);

const meta = {
  title: "Kit/Overlays/Menu",
  component: Menu,
  subcomponents: { MoreMenu, MenuItem, MenuCheckboxItem, MenuHeading, MenuNote, MenuSeparator },
  parameters: { layout: "padded" },
  args: { trigger: <Button icon="chevronDown">Options</Button>, label: "Channel options", children: items },
  decorators: [
    (Story) => (
      <div style={{ minHeight: 360 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Menu>;

export default meta;
type Story = StoryObj<typeof meta>;

const open: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getAllByRole("button")[0] as HTMLElement);
  await expect(await within(document.body).findByRole("menu")).toBeVisible();
};

export const Closed: Story = {};
export const Open: Story = { play: open };
export const More: Story = {
  name: "More menu",
  render: (args) => (
    <div style={{ display: "flex", justifyContent: "flex-end", width: 320 }}>
      <MoreMenu label="Actions for Ada">{args.children}</MoreMenu>
    </div>
  ),
  play: open,
};
