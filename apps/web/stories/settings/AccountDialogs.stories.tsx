import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { withChatPrefs } from "../../test/fake-api";
import { ORG_ID } from "../app";
import { dialogOpen, press } from "../plays";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Account dialogs",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      files: ["components/OpenOnPhone.tsx", "components/WallpaperDialog.tsx", "components/StorageSettings.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const ACCOUNT = `/org/${ORG_ID}/settings/account`;
const STORAGE = `/org/${ORG_ID}/settings/storage`;

/** Open on another device: the QR code the phone app scans. */
export const OpenOnPhone: StoryObj = settingsScreen(ACCOUNT, {
  play: async () => {
    await press(/^Open on another device/);
    await dialogOpen("Open on another device");
  },
});

/** The same dialog's Computer tab: a code to type on the other computer's sign-in page. */
export const OpenOnComputer: StoryObj = settingsScreen(ACCOUNT, {
  play: async () => {
    await press(/^Open on another device/);
    const dialog = within(await dialogOpen("Open on another device"));
    await userEvent.click(await dialog.findByRole("tab", { name: "Computer" }, { timeout: 5000 }));
    await dialog.findByRole("tabpanel", {}, { timeout: 5000 });
  },
});

/** Background: the one behind every conversation, chosen for oneself. */
export const Wallpaper: StoryObj = settingsScreen(ACCOUNT, {
  state: (s) => withChatPrefs(s),
  play: async () => {
    const [title] = await within(document.body).findAllByText("Background", {}, { timeout: 5000 });
    const row = title?.closest(".ac-setrow") as HTMLElement;
    await userEvent.click(await within(row).findByRole("button", { name: "Choose" }, { timeout: 5000 }));
    await dialogOpen();
  },
});

const ownStorage = async () => {
  const page = within(document.body);
  await userEvent.click(await page.findByRole("radio", { name: /Your own storage/ }, { timeout: 5000 }));
  await press("Connect storage");
};

/** Storage: the services a workspace can keep its files in. */
export const StoragePickService: StoryObj = settingsScreen(STORAGE, {
  play: async () => {
    await ownStorage();
    await dialogOpen("Where is your storage?");
  },
});

/** Cloudflare R2's steps: the bucket, the key, and the test before it is used. */
export const StorageR2Steps: StoryObj = {
  ...settingsScreen(STORAGE, {
    play: async () => {
      await ownStorage();
      const dialog = within(await dialogOpen("Where is your storage?"));
      await userEvent.click(await dialog.findByRole("button", { name: /Cloudflare R2/ }, { timeout: 5000 }));
      await within(await dialogOpen()).findByText("R2 address", {}, { timeout: 5000 });
    },
  }),
  tags: ["long-text"],
};
