import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { COMPACT_QUERY } from "@/components/NavDrawer";
import { ENG_ID, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/Search",
  parameters: {
    covers: {
      route: "/org/$orgId/search",
      files: ["pages/SearchPage.tsx", "components/search/SearchResultsPanel.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const path = `/org/${ORG_ID}/search`;

export const Start: StoryObj = screen(path);

/** Searching inside one conversation (`?in=`). */
export const InOneChannel: StoryObj = screen(`${path}?in=${ENG_ID}`);

export const Results: StoryObj = screen(path, {
  play: async () => {
    const [box] = await within(document.body).findAllByRole("combobox", { name: "Search" }, { timeout: 5000 });
    await userEvent.type(box as HTMLElement, "deploy");
    await expect(box as HTMLElement).toHaveValue("deploy");
  },
});

/**
 * The header's search in #eng, Enter pressed: the results in the conversation's side pane. A phone sorts them from a
 * menu, opened here; a wider window has a select in its place.
 */
export const ResultsBesideTheConversation: StoryObj = screen(`/org/${ORG_ID}/c/${ENG_ID}`, {
  play: async () => {
    const page = within(document.body);
    const header = within(document.querySelector(".channel__header") as HTMLElement);
    await userEvent.click(await header.findByRole("button", { name: "Search" }, { timeout: 5000 }));
    const box = await page.findByRole("combobox", { name: "Search" }, { timeout: 5000 });
    await userEvent.type(box, "login");
    // The search runs a beat after the last key.
    await new Promise((done) => setTimeout(done, 400));
    await userEvent.type(box, "{Enter}");
    const panel = within(await page.findByRole("complementary", { name: "Search results" }, { timeout: 5000 }));
    await panel.findAllByRole("article", {}, { timeout: 5000 });
    if (!window.matchMedia(COMPACT_QUERY).matches) return;
    await userEvent.click(panel.getByRole("button", { name: "Sort" }));
    await expect(await page.findByRole("menu", {}, { timeout: 5000 })).toBeVisible();
  },
});
