import type { ApiClient } from "@agenteschat/client";
import { SYSTEM, writeDocument } from "@agenteschat/live";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor, within } from "storybook/test";
import { fakeLiveOf, ORG_ID } from "../../test/fake-api";
import { dialogOpen, press } from "../plays";
import { filesScreen as screen } from "./page";

const meta = {
  title: "Web/Files/Live files",
  parameters: {
    covers: {
      route: "/org/$orgId/drive_/$fileId",
      files: [
        "components/live/LiveFilePage.tsx",
        "components/live/LiveHeader.tsx",
        "components/live/VersionsPanel.tsx",
        "components/live/FileConversation.tsx",
        "components/live/document/DocumentEditor.tsx",
        "components/live/spreadsheet/Spreadsheet.tsx",
        "components/live/slides/Slides.tsx",
        "components/live/canvas/Canvas.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const drive = `/org/${ORG_ID}/drive`;
const page = () => within(document.body);

type Kind = "document" | "spreadsheet" | "slides" | "canvas";
const FILES: Record<Kind, string> = {
  document: "Summer campaign brief",
  spreadsheet: "Budget 2027",
  slides: "Board update",
  canvas: "Onboarding flow sketch",
};

/** Adds the four files before the Drive reads its list. */
const addFiles = async (api: ApiClient) => {
  const live = fakeLiveOf.get(api);
  if (!live) throw new Error("no live fake");
  await live.addFile(ORG_ID, {
    kind: "document",
    title: FILES.document,
    init: (doc) =>
      void writeDocument(
        doc,
        [
          { type: "heading", id: "h1aaaaaaaa", level: 1, runs: [{ text: "Summer campaign" }] },
          { type: "paragraph", id: "p1aaaaaaaa", runs: [{ text: "People aged 25 to 40, on mobile." }] },
          { type: "paragraph", id: "p2aaaaaaaa", list: "bullet", runs: [{ text: "Main banner" }] },
        ],
        SYSTEM,
      ),
  });
  await live.addFile(ORG_ID, { kind: "spreadsheet", title: FILES.spreadsheet });
  await live.addFile(ORG_ID, { kind: "slides", title: FILES.slides });
  await live.addFile(ORG_ID, { kind: "canvas", title: FILES.canvas });
};

/** The Drive holds one live file of each kind; the story opens the one it names, as a person would, from its card. */
const opened = (kind: Kind, after?: StoryObj["play"]) =>
  screen(drive, {
    prepare: addFiles,
    play: async (context) => {
      const [card] = await page().findAllByText(FILES[kind], {}, { timeout: 5000 });
      await userEvent.click(card as HTMLElement);
      await waitFor(() => page().getByRole("textbox", { name: /file name/i }), { timeout: 10000 });
      await after?.(context);
    },
  });

/** A document. */
export const Document: StoryObj = opened("document");

/** A spreadsheet. */
export const Spreadsheet: StoryObj = opened("spreadsheet");

/** A presentation, with its slide rail. */
export const Slides: StoryObj = opened("slides");

/** A canvas, with its tools. */
export const Canvas: StoryObj = opened("canvas");

/** The Drive's cards for the live files: each shows a preview of its content. */
export const DriveCards: StoryObj = screen(drive, { prepare: addFiles });

/** A file's versions. */
export const Versions: StoryObj = opened("document", async () => {
  await press(/Versions|History/);
  await page().findAllByText(/Version|version/, {}, { timeout: 5000 });
});

/** The keyboard shortcuts of a file. */
export const Shortcuts: StoryObj = opened("spreadsheet", async () => {
  await userEvent.keyboard("?");
  await dialogOpen();
});
