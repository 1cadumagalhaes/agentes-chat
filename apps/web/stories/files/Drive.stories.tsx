import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { ORG_ID } from "../../test/fake-api";
import { dialogOpen, press } from "../plays";
import { filesScreen as screen } from "./page";

const meta = {
  title: "Web/Files/Drive",
  parameters: {
    covers: {
      route: "/org/$orgId/drive",
      files: [
        "pages/DrivePage.tsx",
        "components/drive/DriveTrash.tsx",
        "components/live/NewFile.tsx",
        "components/artifacts/ArtifactViewer.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const drive = `/org/${ORG_ID}/drive`;
const page = () => within(document.body);

/** Everything the agents and people made, as cards. */
export const Grid: StoryObj = screen(drive, {});

/** The same files in the list, grouped. */
export const List: StoryObj = screen(drive, {
  play: async () => {
    await press(/^Display/);
    const menu = await page().findByRole("menu", {}, { timeout: 5000 });
    await userEvent.click(await within(menu).findByText("List"));
  },
});

/** The Display menu: view, grouping and sort. */
export const DisplayMenu: StoryObj = screen(drive, {
  play: async () => {
    await press(/^Display/);
    await expect(await page().findByRole("menu", {}, { timeout: 5000 })).toBeVisible();
  },
});

/** The Filter menu. */
export const FilterMenu: StoryObj = screen(drive, {
  play: async () => {
    await press(/^Filter/);
    await expect(await page().findByRole("menu", {}, { timeout: 5000 })).toBeVisible();
  },
});

/** New: a folder or a live file of each kind. */
export const NewMenu: StoryObj = screen(drive, {
  play: async () => {
    await press("New");
    await expect(await page().findByRole("menu", {}, { timeout: 5000 })).toBeVisible();
  },
});

/** New folder, asked for its name. */
export const NewFolderDialog: StoryObj = screen(drive, {
  play: async () => {
    await press("New");
    const menu = await page().findByRole("menu", {}, { timeout: 5000 });
    await userEvent.click(await within(menu).findByRole("menuitem", { name: /New folder/ }));
    await dialogOpen();
  },
});

/** A search that finds nothing. */
export const NoResults: StoryObj = screen(drive, {
  play: async () => {
    const [search] = await page().findAllByRole("textbox", { name: "Search files" }, { timeout: 5000 });
    await userEvent.type(search as HTMLElement, "zzzz-nothing");
    await page().findByText("No files match these filters.", {}, { timeout: 5000 });
  },
});

/** Folders on top of the files, one with a very long name, and the path inside one. */
export const Folders: StoryObj = {
  ...screen(drive, {
    prepare: async (api) => {
      await api.artifacts.createFolder(ORG_ID, { name: "Reports", parentId: null });
      await api.artifacts.createFolder(ORG_ID, {
        name: "Customer interviews and the research notes that came out of every one of them in the autumn",
        parentId: null,
      });
      await api.artifacts.createFolder(ORG_ID, {
        name: "Supercalifragilisticexpialidocious-unbreakable-folder-name",
        parentId: null,
      });
    },
  }),
  tags: ["long-text"],
};

/** A folder with nothing in it. */
export const FolderEmpty: StoryObj = screen(drive, {
  prepare: async (api) => {
    await api.artifacts.createFolder(ORG_ID, { name: "Reports", parentId: null });
  },
  play: async () => {
    const [folder] = await page().findAllByRole("button", { name: /Reports/ }, { timeout: 5000 });
    await userEvent.click(folder as HTMLElement);
    await page().findByText("This folder is empty", {}, { timeout: 5000 });
  },
});

/** Two files selected: the selection bar. */
export const Selection: StoryObj = screen(drive, {
  play: async () => {
    const boxes = await page().findAllByRole("checkbox", {}, { timeout: 5000 });
    await userEvent.click(boxes[0] as HTMLElement);
    await userEvent.click(boxes[1] as HTMLElement);
    await page().findByText(/2 selected/, {}, { timeout: 5000 });
  },
});

/** The trash. */
export const Trash: StoryObj = screen(drive, {
  play: async () => {
    await press("Trash");
    await page().findByRole("button", { name: "Back to Drive" }, { timeout: 5000 });
  },
});

/** A file opened in the viewer, from its card. */
export const Viewer: StoryObj = screen(drive, {
  play: async () => {
    const hit = document.querySelector(".drive-card .drive-hit") as HTMLElement | null;
    if (!hit) throw new Error("no file card on the Drive");
    await userEvent.click(hit);
    await dialogOpen();
  },
});
