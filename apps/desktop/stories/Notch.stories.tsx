import type { Meta, StoryObj } from "@storybook/react-vite";
import { desktopWindow } from "./window";

// The island under a MacBook's notch (`src/windows/Notch.tsx`), drawn over a plain wallpaper by the dev frame.
const meta = {
  title: "Desktop/Notch",
  tags: ["fixed-size"],
  parameters: { layout: "fullscreen", covers: ["window/notch"] },
} satisfies Meta;
export default meta;

/** Agents at work: their count on the wings. */
export const Working: StoryObj = desktopWindow("window=notch&scenario=selfhost&mac=ready&requests=0");

/** Opened with a click: one row per agent at work. */
export const Open: StoryObj = desktopWindow("window=notch&scenario=selfhost&mac=ready&requests=0", {
  play: async () => {
    document.querySelector<HTMLButtonElement>(".dk-notch__hit")?.click();
  },
});
