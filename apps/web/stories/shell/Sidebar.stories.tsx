import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { type FakeState, meAsAdmin, meWithRole } from "../../test/fake-api";
import { ENG_ID, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Shell/Sidebar",
  parameters: {
    covers: {
      route: "/org/$orgId",
      files: ["components/Sidebar.tsx", "components/SidebarSetup.tsx", "components/StatusDialog.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const path = `/org/${ORG_ID}/c/${ENG_ID}`;
const page = () => within(document.body);

/** The sidebar of a team workspace: tools column, channels, agents, people. */
export const Team: StoryObj = screen(path);

const personalState = (s: FakeState) => {
  const org = s.me?.organizations[0];
  if (org) org.mode = "personal";
  return s;
};

/** A workspace that is one person's own: the person on top, the agents with no header. */
export const Personal: StoryObj = screen(path, { state: personalState });

/** A member with the Admin role: the same sidebar as an owner's, minus what only owners hold. */
export const Admin: StoryObj = screen(path, {
  state: (s) => {
    meAsAdmin(s);
    return s;
  },
});

/** A plain member with no extra permissions. */
export const Member: StoryObj = screen(path, {
  state: (s) => {
    meWithRole(s, []);
    return s;
  },
});

const crowded = (s: FakeState) => {
  const long = "A channel whose name goes on and on past the width of the sidebar column";
  for (let i = 0; i < 24; i++) {
    const id = `ch-many-${i}`;
    s.channels.push({
      id,
      name: i === 0 ? long : `project-${i}`,
      topic: "",
      visibility: "public",
      isMember: true,
      createdAt: "2026-09-01T10:00:00Z",
    });
    s.channelMembers[id] = [{ type: "person", id: "u-walter" }];
  }
  return s;
};

/** Many channels and a very long channel name. */
export const ManyChannels: StoryObj = { ...screen(path, { state: crowded }), tags: ["long-text"] };
ManyChannels.name = "Many channels";

/** The workspace menu: workspaces, options. */
export const WorkspaceMenuOpen: StoryObj = screen(path, {
  play: async () => {
    const [button] = await page().findAllByRole("button", { name: "Acme workspace menu" }, { timeout: 5000 });
    await userEvent.click(button as HTMLElement);
    await expect(await page().findByRole("dialog", {}, { timeout: 5000 })).toBeVisible();
  },
});
WorkspaceMenuOpen.name = "Workspace menu open";

/** The account menu at the foot of the sidebar. */
export const AccountMenuOpen: StoryObj = screen(path, {
  play: async () => {
    const [button] = await page().findAllByRole("button", { name: /^Account: / }, { timeout: 5000 });
    await userEvent.click(button as HTMLElement);
    await expect(await page().findByText("Edit profile", {}, { timeout: 5000 })).toBeVisible();
  },
});
AccountMenuOpen.name = "Account menu open";

/** The account menu of a personal workspace, opened from the person on top. */
export const PersonalAccountMenuOpen: StoryObj = screen(path, {
  state: personalState,
  play: async () => {
    const [button] = await page().findAllByRole("button", { name: /^Account: / }, { timeout: 5000 });
    await userEvent.click(button as HTMLElement);
    await expect(await page().findByText("Edit profile", {}, { timeout: 5000 })).toBeVisible();
  },
});
PersonalAccountMenuOpen.name = "Personal account menu open";

/** Set status, from the account menu. */
export const StatusDialogOpen: StoryObj = screen(path, {
  play: async () => {
    const [button] = await page().findAllByRole("button", { name: /^Account: / }, { timeout: 5000 });
    await userEvent.click(button as HTMLElement);
    await userEvent.click(await page().findByText("Set status", {}, { timeout: 5000 }));
    await expect(await page().findByRole("dialog", { name: "Set status" }, { timeout: 5000 })).toBeVisible();
  },
});
StatusDialogOpen.name = "Status dialog open";

/** The More tools popover. */
export const MoreToolsOpen: StoryObj = screen(path, {
  play: async () => {
    const [button] = await page().findAllByRole("button", { name: "More" }, { timeout: 5000 });
    await userEvent.click(button as HTMLElement);
    await expect(await page().findByRole("dialog", { name: "More" }, { timeout: 5000 })).toBeVisible();
  },
});
MoreToolsOpen.name = "More tools open";

/** Customize sidebar, reached from the More popover. */
export const CustomizeSidebarOpen: StoryObj = screen(path, {
  play: async () => {
    const [more] = await page().findAllByRole("button", { name: "More" }, { timeout: 5000 });
    await userEvent.click(more as HTMLElement);
    await userEvent.click(await page().findByRole("button", { name: "Customize sidebar" }, { timeout: 5000 }));
    await expect(await page().findByRole("dialog", { name: "Customize sidebar" }, { timeout: 5000 })).toBeVisible();
  },
});
CustomizeSidebarOpen.name = "Customize sidebar open";
