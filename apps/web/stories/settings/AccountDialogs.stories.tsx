import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor, within } from "storybook/test";
import { type FakeState, withChatPrefs } from "../../test/fake-api";
import { ORG_ID } from "../app";
import { dialogOpen, press } from "../plays";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Account and workspace dialogs",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      files: [
        "components/AccountSettings.tsx",
        "components/AddPassword.tsx",
        "components/AppIconPicker.tsx",
        "components/DeleteAccount.tsx",
        "components/DeleteWorkspace.tsx",
        "components/ApprovalsLevelDialog.tsx",
        "components/OpenOnPhone.tsx",
        "components/WallpaperDialog.tsx",
        "components/StorageSettings.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const ACCOUNT = `/org/${ORG_ID}/settings/account`;
const GENERAL = `/org/${ORG_ID}/settings/general`;
const STORAGE = `/org/${ORG_ID}/settings/storage`;

/** Waits for the first element `find` returns, then clicks it. */
const clickWhen = async (find: () => HTMLElement | null | undefined, what: string) => {
  const el = await waitFor(
    () => {
      const found = find();
      if (!found) throw new Error(`no ${what} yet`);
      return found;
    },
    { timeout: 5000 },
  );
  await userEvent.click(el);
};

/** A settings row that opens its dialog, by the words it starts with. */
const openRow = (title: string) =>
  clickWhen(
    () =>
      [...document.querySelectorAll<HTMLElement>("button.ac-setrow--open")].find((b) =>
        // The profile's row leads with the face, whose initial comes first in its words.
        b.textContent?.includes(title),
      ),
    `row ${title}`,
  );

/** A fold of a danger card ("Delete account", "Reset or delete"), opened. */
const openFold = (words: string) =>
  clickWhen(
    () =>
      [...document.querySelectorAll<HTMLElement>(".settings-danger summary")].find((s) =>
        s.textContent?.includes(words),
      ),
    `fold ${words}`,
  );

const rowDialog = (title: string, state?: (s: FakeState) => FakeState) =>
  settingsScreen(ACCOUNT, {
    state,
    play: async () => {
      await openRow(title);
      await dialogOpen();
    },
  });

/** Profile: name, handle, time zone and photo. */
export const Profile: StoryObj = rowDialog("Profile");

/** Email: the new address, then the code sent to the current one. */
export const ChangeEmail: StoryObj = rowDialog("Email");

/** An account that has a password: a new one in its place. */
export const NewPassword: StoryObj = rowDialog("Create a new password");

/** An account that signs in with Google only: a password to add. */
export const AddPassword: StoryObj = rowDialog("Add a password", (s) => {
  if (s.me) s.me.user = { ...s.me.user, hasPassword: false };
  return s;
});

/** This device's app icon: the icons, then the workspace's agents drawn as one. */
export const AppIcon: StoryObj = rowDialog("App icon");

/** Delete account, from its fold at the end of Your account. */
export const DeleteAccount: StoryObj = settingsScreen(ACCOUNT, {
  play: async () => {
    await openFold("Delete account");
    const card = document.querySelector<HTMLElement>(".settings-danger") as HTMLElement;
    await userEvent.click(await within(card).findByRole("button", { name: "Delete account" }, { timeout: 5000 }));
    await dialogOpen("Delete your whole account?");
  },
});

/** General › Reset or delete › Delete workspace: its name typed, then the code. */
export const DeleteWorkspace: StoryObj = settingsScreen(GENERAL, {
  play: async () => {
    await openFold("Reset or delete");
    const card = document.querySelector<HTMLElement>(".settings-danger") as HTMLElement;
    await userEvent.click(await within(card).findByRole("button", { name: "Delete workspace" }, { timeout: 5000 }));
    await dialogOpen("Delete Acme?");
  },
});

/** General › Reset or delete › Reset workspace: everything goes but the people. */
export const ResetWorkspace: StoryObj = settingsScreen(GENERAL, {
  play: async () => {
    await openFold("Reset or delete");
    const card = document.querySelector<HTMLElement>(".settings-danger") as HTMLElement;
    await userEvent.click(await within(card).findByRole("button", { name: "Reset workspace" }, { timeout: 5000 }));
    await dialogOpen("Reset Acme?");
  },
});

/** General › Approvals › Change: the three levels for the whole workspace. */
export const ApprovalsLevel: StoryObj = settingsScreen(GENERAL, {
  play: async () => {
    await clickWhen(
      () =>
        [...document.querySelectorAll<HTMLElement>(".ac-setrow")]
          .filter((r) => r.textContent?.startsWith("Approvals"))
          .flatMap((r) => [...r.querySelectorAll<HTMLElement>("button")])
          .find((b) => b.textContent === "Change"),
      "Approvals row",
    );
    await dialogOpen("Approvals");
  },
});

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
export const StorageR2Steps: StoryObj = settingsScreen(STORAGE, {
  play: async () => {
    await ownStorage();
    const dialog = within(await dialogOpen("Where is your storage?"));
    await userEvent.click(await dialog.findByRole("button", { name: /Cloudflare R2/ }, { timeout: 5000 }));
    await within(await dialogOpen()).findByText("R2 address", {}, { timeout: 5000 });
  },
});
