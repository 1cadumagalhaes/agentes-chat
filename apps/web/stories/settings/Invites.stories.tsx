import type { InvitationWithStatus, InviteLink } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { ADMIN_ROLE_ID, type FakeState } from "../../test/fake-api";
import { ENG_ID, NOW, ORG_ID } from "../app";
import { dialogOpen, openMenu, press } from "../plays";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Invites",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      files: [
        "components/invite/EditDialogs.tsx",
        "components/invite/InviteFields.tsx",
        "components/roles/RolesPicker.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const invites = `/org/${ORG_ID}/settings/invites`;
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();

const link = (over: Partial<InviteLink> & Pick<InviteLink, "id">): InviteLink => ({
  url: `https://agentes.example.com/invite/${over.id}`,
  expiresAt: days(6),
  createdAt: days(-1),
  createdBy: "Walter",
  createdByUserId: "u-walter",
  waiting: 0,
  plain: true,
  roleIds: [],
  channelIds: [],
  agentIds: [],
  maxUses: null,
  uses: 0,
  ...over,
});

const invitation = (
  over: Partial<InvitationWithStatus> & Pick<InvitationWithStatus, "id" | "email">,
): InvitationWithStatus => ({
  role: "member",
  roleIds: [],
  status: "pending",
  expiresAt: days(5),
  createdAt: days(-2),
  invitedBy: "Walter",
  url: `https://agentes.example.com/invite/tok-${over.id}`,
  ...over,
});

/** Acme's links (its own, and one that gives Admin and #eng to one person), an invitation and a request to join. */
function withInvites(s: FakeState): FakeState {
  s.inviteLinks = [
    link({ id: "link-plain", uses: 4 }),
    link({ id: "link-admin", plain: false, roleIds: [ADMIN_ROLE_ID], channelIds: [ENG_ID], maxUses: 1 }),
  ];
  s.invitations.push(invitation({ id: "inv-maria", email: "maria@example.com", channelIds: [ENG_ID] }));
  s.joinRequests = [
    {
      id: "r1",
      name: "Ana Souza",
      email: "ana@example.com",
      note: "The new designer on the site team",
      verified: true,
      confirmed: true,
      createdAt: days(-0.1),
      expiresAt: days(12),
    },
  ];
  return s;
}

const filled = (play?: StoryObj["play"]) => settingsScreen(invites, { state: withInvites, play });

/** Settings › Invites, as the workspace's owner sees it. */
export const Invites: StoryObj = { ...settingsScreen(invites), tags: ["long-text"] };

/** A request to join, two links and an invitation sent by email. */
export const Filled: StoryObj = filled();

/** Edit a link: its address, role, channels, agents and limits. */
export const EditLink: StoryObj = filled(async () => {
  await openMenu("More actions for the Admin link");
  await press("Edit", "menuitem");
  await dialogOpen("Invitation link");
});

/** Edit an invitation: its role, channels and agents. */
export const EditInvitation: StoryObj = filled(async () => {
  await openMenu("More for maria@example.com");
  await press("Edit", "menuitem");
  await dialogOpen("Invitation for maria@example.com");
});

/** A link's role field, open: the roles it may give. */
export const LinkRoleMenu: StoryObj = filled(async () => {
  await openMenu("More actions for the Admin link");
  await press("Edit", "menuitem");
  const dialog = await dialogOpen("Invitation link");
  await userEvent.click(within(dialog).getByLabelText("Role"));
  await expect(await within(document.body).findByRole("menu", { name: "Role" }, { timeout: 5000 })).toBeVisible();
});

/** The roles a request to join comes in with, picked before letting the person in. */
export const RequestRoles: StoryObj = filled(async () => {
  await openMenu("Roles for Ana Souza");
});
