import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor, within } from "storybook/test";
import { Button } from "../src/components/Button";
import { VideoPlayer, type VideoPlayerLabels } from "../src/components/VideoPlayer";

const labels: VideoPlayerLabels = {
  play: "Play",
  pause: "Pause",
  replay: "Watch again",
  seek: "Position in the video",
  volume: "Volume",
  mute: "Mute",
  unmute: "Unmute",
  speed: (speed) => `Speed ${speed}`,
  fullscreen: "Full screen",
  exitFullscreen: "Exit full screen",
  open: "Open",
};

// Four seconds of a still frame, in packages/ui/stories/media (served at /media), one file per shape: VP9, which
// Chrome plays without licensed codecs.
const clip = (file: string) => ({ src: `/media/${file}`, name: file });

const meta = {
  title: "Kit/Media/VideoPlayer",
  component: VideoPlayer,
  parameters: { layout: "padded" },
  args: { ...clip("acme-demo.webm"), labels, onOpen: fn(), onFailed: fn() },
  decorators: [
    (Story) => (
      <div style={{ width: 420 }}>
        <Story />
      </div>
    ),
  ],
  // Pictured once the video has loaded and stopped fetching: its first frame drawn and its length known.
  play: async ({ canvasElement }) => {
    const video = canvasElement.querySelector("video");
    const loaded = () =>
      !!video &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.networkState === HTMLMediaElement.NETWORK_IDLE &&
      !video.seeking;
    await waitFor(() => expect(loaded()).toBe(true), { timeout: 5000 });
    await within(canvasElement).findAllByText(/0:04/);
  },
} satisfies Meta<typeof VideoPlayer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Tile: Story = {};
export const TileUpright: Story = {
  name: "Tile, upright phone video",
  args: { ...clip("acme-demo-upright.webm"), ratio: 9 / 16 },
};
export const TileWide: Story = { name: "Tile, ultra wide", args: { ...clip("acme-demo-wide.webm"), ratio: 21 / 9 } };
export const TileWithActions: Story = {
  name: "Tile with actions",
  args: { actions: <Button size="sm">Download</Button> },
};
const viewerBox: Story["decorators"] = [
  (Story) => (
    <div style={{ width: 640, height: 360 }}>
      <Story />
    </div>
  ),
];

export const Viewer: Story = { args: { variant: "viewer", onOpen: undefined }, decorators: viewerBox };
export const ViewerWithOverlay: Story = {
  name: "Viewer with a button over the picture",
  args: { variant: "viewer", onOpen: undefined, children: <Button size="sm">Back to Acme</Button> },
  decorators: viewerBox,
};
