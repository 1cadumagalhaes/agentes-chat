import type { InvitationWithStatus, InviteLink, JoinRequest } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { ADA_ID, ENG_ID, NOW, ORG_ID } from "../app";
import { dialogOpen, openMenu, openMenuInView, press } from "../plays";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Invites",
  parameters: { covers: { route: "/org/$orgId/settings/$section" } },
} satisfies Meta;
export default meta;

/** Settings › Invites, as the workspace's owner sees it. */
export const Invites: StoryObj = { ...settingsScreen(`/org/${ORG_ID}/settings/invites`), tags: ["long-text"] };

const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

const REQUEST: JoinRequest = {
  id: "req-1",
  name: "Sam Lee",
  email: "sam@example.com",
  note: "Hi! I joined the support team this week.",
  verified: true,
  confirmed: true,
  link: { id: "link-1", createdBy: "Walter", roleIds: [], channelIds: [ENG_ID], agentIds: [ADA_ID], full: false },
  createdAt: at(-3),
  expiresAt: at(12 * 24),
};

const LINK: InviteLink = {
  id: "link-1",
  url: "http://localhost:3000/invite/link-1",
  expiresAt: at(5 * 24),
  createdAt: at(-48),
  createdBy: "Walter",
  createdByUserId: "u-walter",
  waiting: 1,
  plain: false,
  roleIds: [],
  channelIds: [ENG_ID],
  agentIds: [ADA_ID],
  maxUses: 10,
  uses: 3,
};

const INVITATION: InvitationWithStatus = {
  id: "inv-1",
  email: "kim@example.com",
  role: "member",
  roleIds: [],
  channelIds: [ENG_ID],
  agentIds: [ADA_ID],
  status: "pending",
  expiresAt: at(6 * 24),
  createdAt: at(-24),
  invitedBy: "Walter",
  url: "http://localhost:3000/invite/tok-inv-1",
};

/** A request waiting, a link with what it gives, and an invitation sent by email. */
const filled = (s: FakeState) => {
  s.joinRequests = [REQUEST];
  s.inviteLinks = [LINK];
  s.invitations.push(INVITATION);
  return s;
};

const invites = `/org/${ORG_ID}/settings/invites`;
const opens = {
  layout: "fullscreen",
  covers: { route: "/org/$orgId/settings/$section", files: ["pages/InvitesPage.tsx"] },
};

/** Everything at once: who waits for an answer, the links, the invitations sent. */
export const Filled: StoryObj = settingsScreen(invites, { state: filled });

/** The ⋯ beside Invite people: the workspace's invitation link to copy. */
export const LinkToCopy: StoryObj = {
  ...settingsScreen(invites, {
    play: async () => {
      await openMenu("More options");
      await expect(
        await within(document.body).findByRole("menuitem", { name: "Copy invitation link" }, { timeout: 5000 }),
      ).toBeVisible();
    },
  }),
  parameters: opens,
};

/** A link's ⋯: edit what it gives, turn it off. */
export const LinkMenu: StoryObj = {
  ...settingsScreen(invites, {
    state: filled,
    play: () => openMenuInView("More actions for the Member link").then(() => undefined),
  }),
  parameters: opens,
};

/** Turning a link off asks first, and says who still waits through it. */
export const TurnOffLink: StoryObj = {
  ...settingsScreen(invites, {
    state: filled,
    play: async () => {
      await openMenuInView("More actions for the Member link");
      await press("Turn off link", "menuitem");
      await dialogOpen("Turn off the link?");
    },
  }),
  parameters: opens,
};

/** An invitation's ⋯: edit it, cancel it; its link keeps working until then. */
export const InvitationMenu: StoryObj = {
  ...settingsScreen(invites, {
    state: filled,
    play: () => openMenuInView("More for kim@example.com").then(() => undefined),
  }),
  parameters: opens,
};
