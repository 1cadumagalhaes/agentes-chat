import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { ENG_ID, ORG_ID, screen } from "../app";

// In the desktop app a right click anywhere opens the app's own menu; a browser keeps its own there.
const meta = {
  title: "Desktop/Web app/Context menu",
  parameters: {
    covers: { route: "/org/$orgId/c/$channelId", desktop: ["components/DesktopMenus.tsx#ContextMenuHost"] },
  },
} satisfies Meta;
export default meta;

/** A right click on the title bar: back, forward, reload and search. */
export const OnThePage: StoryObj = screen(`/org/${ORG_ID}/c/${ENG_ID}`, {
  desktop: {},
  play: async () => {
    const bar = document.querySelector(".titlebar");
    if (!bar) throw new Error("no title bar");
    const box = bar.getBoundingClientRect();
    bar.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
      }),
    );
    await expect(
      await within(document.body).findByRole("menuitem", { name: "Reload" }, { timeout: 5000 }),
    ).toBeVisible();
  },
});
OnThePage.name = "Right click on the page";
