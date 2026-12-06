import type { Meta, StoryObj } from "@storybook/react-vite";
import { SkyGlow } from "../src/components/PixelSky";

// The glow fills its parent, which must be positioned and clip it.
const box = { position: "relative", width: 240, height: 160, overflow: "hidden" } as const;

const meta = {
  title: "Kit/Art/SkyGlow",
  component: SkyGlow,
  parameters: { layout: "centered" },
  render: (args) => (
    <div style={box}>
      <SkyGlow {...args} />
    </div>
  ),
} satisfies Meta<typeof SkyGlow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Bare: Story = { args: { bare: true, color: "teal" } };
export const Colors: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 8 }}>
      {(["sky", "violet", "rose", "amber", "green", "graphite"] as const).map((color) => (
        <div key={color} style={{ ...box, width: 120, height: 120 }}>
          <SkyGlow color={color} />
        </div>
      ))}
    </div>
  ),
};
