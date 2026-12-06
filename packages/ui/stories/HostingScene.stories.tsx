import type { Meta, StoryObj } from "@storybook/react-vite";
import { HostingScene, PlaceScene } from "../src/components/HostingScene";

const meta = {
  title: "Kit/Scenes/HostingScene",
  component: HostingScene,
  subcomponents: { PlaceScene },
  parameters: { layout: "padded" },
  args: { hosting: "cloud", shape: "band" },
  decorators: [
    (Story) => (
      <div style={{ width: 520 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof HostingScene>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CloudBand: Story = { name: "Cloud, band" };
export const OwnServerBand: Story = { name: "Own server, band", args: { hosting: "own" } };
export const CloudTall: Story = { name: "Cloud, tall", args: { shape: "tall" } };
export const OwnServerTall: Story = { name: "Own server, tall", args: { hosting: "own", shape: "tall" } };
export const Places: Story = {
  render: () => (
    <div style={{ display: "grid", gap: 12 }}>
      <PlaceScene place="cloud" shape="band" />
      <PlaceScene place="here" computer="mac" shape="band" />
      <PlaceScene place="here" computer="windows" shape="band" />
      <PlaceScene place="here" computer="linux" shape="band" />
      <PlaceScene place="box" shape="band" />
    </div>
  ),
};
export const PlaceTall: Story = {
  name: "Place, tall",
  render: () => (
    <div style={{ width: 300 }}>
      <PlaceScene place="cloud" shape="tall" />
    </div>
  ),
};
export const Narrow: Story = {
  render: () => (
    <div style={{ width: 280 }}>
      <HostingScene hosting="cloud" shape="band" />
    </div>
  ),
};
