import type { Meta, StoryObj } from "@storybook/react-vite";
import { within } from "storybook/test";
import { desktopStrings, systemLocale } from "../src/i18n";
import { cover } from "./cover";
import { desktopWindow, routeAt } from "./window";

// "Send a report" from the app itself (`src/report`), where the server can't send it.
const meta = {
  title: "Desktop/Report panel",
  tags: ["fixed-size"],
  parameters: { layout: "fullscreen", covers: ["window/report"] },
} satisfies Meta;
export default meta;

/** In the app's language, which the catalog's toolbar picked. */
const words = () => desktopStrings(systemLocale()).report;
const press = async (name: string) => (await within(document.body).findByRole("button", { name })).click();

/** Over the cover, for the server here that won't start. */
export const FromTheCover: StoryObj = {
  ...cover("server=here&phase=failing", {
    play: async () => {
      await press(words().button);
      await within(document.body).findByRole("dialog", { name: words().title });
    },
  }),
  // The cover's panel follows the system's dark mode, which the capture doesn't set.
  tags: ["one-theme", "long-text"],
};

/** From Settings › Activity, for a computer that can't reach its server. */
export const FromSettings: StoryObj = desktopWindow(
  `window=app&scenario=here&mac=ready&requests=0&${routeAt({ screen: "settings", section: "activity" })}`,
  {
    play: async () => {
      await press(words().button);
      await within(document.body).findByRole("dialog", { name: words().title });
    },
  },
);
