import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { TabPanel, Tabs } from "../src/components/Tabs";

const meta = {
  title: "Kit/Navigation/Tabs",
  component: Tabs,
  subcomponents: { TabPanel },
  args: {
    label: "Agent settings",
    value: "profile",
    onValueChange: fn(),
    items: [
      { value: "profile", label: "Profile" },
      { value: "tools", label: "Tools", count: 4 },
      { value: "memory", label: "Memory" },
      { value: "usage", label: "Usage" },
    ],
    children: (
      <>
        <TabPanel value="profile">Ada answers questions about the Acme roadmap.</TabPanel>
        <TabPanel value="tools">GitHub, Linear and the shared drive.</TabPanel>
        <TabPanel value="memory">Nothing remembered yet.</TabPanel>
        <TabPanel value="usage">US$ 12.40 this month.</TabPanel>
      </>
    ),
  },
} satisfies Meta<typeof Tabs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Line: Story = {};
export const Segmented: Story = { args: { variant: "segmented" } };
export const OtherChosen: Story = { name: "Other tab chosen", args: { value: "tools" } };
export const Narrow: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 240 }}>
        <Story />
      </div>
    ),
  ],
};
