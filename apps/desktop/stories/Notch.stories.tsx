import type { Meta, StoryObj } from "@storybook/react-vite";
import type { FakeHost } from "../src/host/fake";
import { desktopWindow } from "./window";

// The island under a MacBook's notch (`src/windows/Notch.tsx`), pictured alone (`story.css` drops the dev frame's
// wallpaper). Black like the hardware in either theme.
const meta = {
  title: "Desktop/Notch",
  tags: ["fixed-size", "one-theme"],
  parameters: { layout: "fullscreen", covers: ["window/notch"] },
} satisfies Meta;
export default meta;

const AT_WORK = "window=notch&scenario=selfhost&mac=ready&requests=0";

/** Agents at work: their count on the wings. */
export const Working: StoryObj = desktopWindow(AT_WORK, { covers: ["notch/working"] });

/** Opened with a click: one row per agent at work. */
export const Open: StoryObj = desktopWindow(AT_WORK, {
  play: async () => {
    document.querySelector<HTMLButtonElement>(".dk-notch__hit")?.click();
  },
});

/** A folder request just came: the island drops for a few seconds. */
export const NeedsYouDrop: StoryObj = desktopWindow(AT_WORK, {
  play: async ({ loaded }) => {
    const host = (loaded.window as { host: FakeHost }).host;
    [...host.runners.values()][0]?.raiseRequest();
  },
  covers: ["notch/needs"],
});

/** The request still waits once the drop is over. */
export const NeedsYou: StoryObj = desktopWindow("window=notch&scenario=selfhost&mac=ready", {
  play: () => new Promise((ok) => setTimeout(ok, 7000)),
});

/** Every workspace paused while work still goes on. */
export const Paused: StoryObj = desktopWindow(`${AT_WORK}&paused=1`, { covers: ["notch/paused"] });
