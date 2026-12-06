import type { ApiClient, VaultItem, VaultOverview } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ADA_ID, NOW, ORG_ID } from "../app";
import { asMember, settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Vault",
  parameters: { covers: { route: "/org/$orgId/settings/$section", files: ["pages/SettingsPage.tsx"] } },
} satisfies Meta;
export default meta;

const at = NOW.toISOString();
const everyone = { everyone: true, roleIds: [], userIds: [], allAgents: false, agentIds: [] };

function item(patch: Partial<VaultItem> & Pick<VaultItem, "id" | "kind" | "title">): VaultItem {
  return {
    scope: "team",
    ownerUserId: null,
    description: "",
    website: null,
    match: "exact",
    username: null,
    keyName: null,
    keyHint: null,
    hasSecret: patch.kind !== "contact",
    contact: null,
    connectionId: null,
    sourceName: null,
    accessFromConnection: false,
    access: everyone,
    missing: false,
    createdByUserId: "u-walter",
    createdByAgentId: null,
    lastUsedAt: null,
    createdAt: at,
    updatedAt: at,
    can: { edit: true, delete: true },
    ...patch,
  };
}

/** The fake server has no Vault: this one only lists a login, a key and a contact. */
const withVault = (manage: boolean) => (api: ApiClient) => {
  const can = { edit: manage, delete: manage };
  const overview: VaultOverview = {
    items: [
      item({
        id: "vi-login",
        kind: "login",
        title: "Acme mail",
        website: "https://mail.example.com",
        username: "ada@example.com",
        access: { ...everyone, agentIds: [ADA_ID] },
        can,
      }),
      item({ id: "vi-key", kind: "key", title: "Payments", keyName: "ACME_API_KEY", keyHint: "a1b2", can }),
      item({
        id: "vi-contact",
        kind: "contact",
        scope: "personal",
        ownerUserId: "u-walter",
        title: "Billing details",
        description: "Invoices for the main office",
      }),
    ],
    connections: [],
    sources: [],
    canManageTeam: manage,
  };
  api.vault = { overview: async () => structuredClone(overview) } as unknown as ApiClient["vault"];
};

/** Settings › Vault, as the workspace's owner sees it. */
export const Vault: StoryObj = {
  ...settingsScreen(`/org/${ORG_ID}/settings/vault`, { prepare: withVault(true) }),
  tags: ["long-text"],
};

/** The same section for a member with no extra permissions. */
export const Member: StoryObj = settingsScreen(`/org/${ORG_ID}/settings/vault`, {
  state: asMember,
  prepare: withVault(false),
});
