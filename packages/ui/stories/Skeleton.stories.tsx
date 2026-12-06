import type { Meta, StoryObj } from "@storybook/react-vite";
import { Skeleton, SkeletonCard, SkeletonList, Spinner } from "../src/components/Skeleton";

const meta = {
  title: "Kit/Status/Skeleton",
  component: Skeleton,
  subcomponents: { SkeletonCard, SkeletonList, Spinner },
  args: { width: 240 },
} satisfies Meta<typeof Skeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Line: Story = {};
export const Shapes: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <Skeleton shape="circle" width={36} height={36} />
      <Skeleton shape="square" width={36} height={36} />
      <Skeleton shape="block" width={160} height={64} />
      <Skeleton shape="line" width={120} />
    </div>
  ),
};
export const CardPlaceholder: Story = { name: "Card", render: () => <SkeletonCard lines={4} /> };
export const List: Story = { render: () => <SkeletonList label="Loading channels" count={5} avatar trailing /> };
export const Spinners: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <Spinner size={14} />
      <Spinner size={16} />
      <Spinner size={24} />
      <Spinner size={32} />
    </div>
  ),
};
