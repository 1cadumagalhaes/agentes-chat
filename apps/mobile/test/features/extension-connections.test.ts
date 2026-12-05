import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ExtensionConnection, ExtensionCredentialState } from "@agenteschat/client";
import { connectionStatus, extensionCredentialLine } from "@agenteschat/client/lib/extensions";
import { subtitleOf } from "../../src/features/activity/logic";
import { notificationHref, notificationWebPath } from "../../src/features/links/logic";
import { notification, translator } from "./fixtures";

/*
 * An extension's outside services on the phone (ADR 0276 §8): a key's notice opens Settings › Extensions, where each
 * service's state shows under its package, in the state's tone and in words VoiceOver reads with the row. Adding a key
 * stays on the web in this version, and the line for a missing one says so.
 */

const read = (f: string) => readFileSync(new URL(`../../src/${f}`, import.meta.url), "utf8");

const keyNotice = (reason: string, text?: string) =>
  notification({
    id: "n1",
    kind: "extension_credential",
    source: { extensionId: "ext-1", label: "Builds", vaultItemId: "vi-1" },
    latest: { reason, title: "Service", ...(text ? { text } : {}) },
  });

const key = (patch: Partial<ExtensionCredentialState> = {}): ExtensionCredentialState => ({
  status: "connected",
  reason: null,
  account: "octo",
  pendingAccount: null,
  hint: null,
  setBy: null,
  setAt: "2026-12-01T10:00:00.000Z",
  lastUsedAt: null,
  itemId: null,
  source: null,
  boundOnly: true,
  picked: false,
  ...patch,
});

const service = (
  workspace: ExtensionCredentialState | null,
  needs: ExtensionConnection["needs"] = { workspace: "paste", person: null },
) => ({ needs, workspace });

test("a key's notice opens Settings › Extensions, here and on the web", () => {
  for (const reason of ["refused", "expired", "account_changed", "expires_soon"]) {
    expect(notificationHref(keyNotice(reason))).toBe("/settings/extensions");
    expect(notificationWebPath(keyNotice(reason), "o1")).toBe("/org/o1/settings/extensions");
  }
});

test("its title says the reason, the service and the extension in the reader's words", async () => {
  const pt = await translator("pt-BR");
  expect(extensionCredentialLine(pt, "pt-BR", keyNotice("refused"))).toBe("Service recusou a chave de Builds");
  expect(extensionCredentialLine(pt, "pt-BR", keyNotice("account_changed", "octo-2"))).toBe(
    "A chave de Service em Builds agora entra como octo-2. Confirme para continuar usando",
  );
  const en = await translator("en");
  expect(extensionCredentialLine(en, "en", keyNotice("expired"))).toBe("The Service key of Builds expired");
  // The list, the card and the island all take the title from here.
  expect(read("features/activity/noticeTitle.ts")).toContain("extensionCredentialLine(t, i18n.language, n)");
  // Nothing under it says the account or the expiry again, never as the server's timestamp.
  const say = () => "said";
  expect(subtitleOf(keyNotice("account_changed", "octo-2"), say)).toBe("");
  expect(subtitleOf(keyNotice("expires_soon", "2026-12-10T12:00:00.000Z"), say)).toBe("");
});

test("each service's line in the phone's words: a missing key is added on the web", async () => {
  const pt = await translator("pt-BR");
  const line = (w: ExtensionCredentialState | null, needs?: ExtensionConnection["needs"]) =>
    connectionStatus(pt, service(w, needs), { place: "phone" });
  expect(line(null)).toEqual({
    text: "Precisa de chave: quem gerencia credenciais adiciona na web",
    tone: "warning",
    icon: "key",
  });
  expect(line(key())).toEqual({ text: "Conectado como octo", tone: "success", icon: "check" });
  expect(line(key({ status: "expired" }))).toEqual({ text: "Expirada", tone: "danger", icon: "alert" });
  expect(line(null, { workspace: null, person: null })).toEqual({
    text: "Não precisa de chave",
    tone: "neutral",
    icon: "globe",
  });
});

test("Settings › Extensions shows each service under its package, in its tone, read out with the row", () => {
  const screen = read("features/extensions/ExtensionsSettings.tsx");
  const row = screen.slice(screen.indexOf("function ExtensionRow("), screen.indexOf("type ServiceLine"));
  // An extension that is off, or reaches no service, asks nothing.
  expect(row).toContain("useExtensionConnections(orgId, ext.id, i18n.language, on && ext.connections.length > 0)");
  expect(row).toContain('connectionStatus(t, service, { place: "phone" })');
  // The row is one element to VoiceOver: the lines it draws are said with its label.
  expect(row).toContain('belowSaid: lines.map((line) => line.text).join(", ")');
  expect(read("ui/Grouped.tsx")).toContain(
    "accessibilityLabel={[leadingSaid, label, labelSuffix, sub, belowSaid, belowText, said, value, valueNote]",
  );
  // An icon and words in the state's tone, never a pill: waiting on someone amber, refused or expired red, connected
  // the ok icon beside the row's plain small words.
  const lines = screen.slice(screen.indexOf("function ServiceLines("), screen.indexOf("function factsOf("));
  expect(lines).toContain('line.tone === "warning" ? c.amberInk : line.tone === "danger" ? c.danger : null');
  expect(lines).toContain('line.tone === "success" ? c.ok : line.tone === "warning" ? c.amber');
  expect(lines).toContain("<LineIcon name={line.icon}");
  expect(lines).not.toContain("Chip");
});
