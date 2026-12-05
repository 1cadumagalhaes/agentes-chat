import { describe, expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import type { AppNotification } from "../src/api/types";
import { applyExtensionEvent } from "../src/extensions/realtime";
import type { ExtensionConnection, ExtensionCredentialState } from "../src/extensions/types";
import { connectionNeedsSomeone, connectionStatus, extensionCredentialLine } from "../src/lib/extensions";
import { openTarget } from "../src/lib/notifications";

/*
 * What the web and the phone both say about an extension's outside services (ADR 0276 §3B.8, §3B.9, §7.4): a
 * service's state, its tone and icon, where a missing key is said, which states wait on someone, an inbox line about a
 * key, where it opens, and the services' state read again when the Vault changes.
 */

const t = ((key: string, params?: Record<string, unknown>) =>
  params && Object.keys(params).length > 0 ? `${key}${JSON.stringify(params)}` : key) as TFunction;

const NOW = Date.parse("2026-12-05T12:00:00.000Z");

function key(patch: Partial<ExtensionCredentialState> = {}): ExtensionCredentialState {
  return {
    status: "connected",
    reason: null,
    account: "octo",
    pendingAccount: null,
    hint: "7890",
    setBy: { id: "u1", name: "Ana" },
    setAt: "2026-12-01T10:00:00.000Z",
    lastUsedAt: null,
    itemId: "vi-1",
    source: null,
    boundOnly: true,
    picked: false,
    ...patch,
  };
}

const service = (workspace: ExtensionCredentialState | null, needs: Partial<ExtensionConnection["needs"]> = {}) => ({
  needs: { workspace: "paste" as const, person: null, ...needs },
  workspace,
});

describe("a service's state (ADR 0276 §3B.9)", () => {
  test("connected as whom and when it was last used: the ok icon, plain words", () => {
    expect(connectionStatus(t, service(key()), { now: NOW })).toEqual({
      text: 'extensions.connections.connectedAs{"account":"octo"}',
      tone: "success",
      icon: "check",
    });
    const used = connectionStatus(t, service(key({ lastUsedAt: "2026-12-05T11:58:00.000Z" })), { now: NOW });
    expect(used.text).toBe(
      'extensions.connections.connectedAs{"account":"octo"} · extensions.connections.usedAgo{"time":"format.minutesAgo{\\"count\\":2}"}',
    );
    // No account named: its last 4 (only who manages it gets them), else just connected.
    expect(connectionStatus(t, service(key({ account: null }))).text).toBe(
      'extensions.connections.connectedHint{"hint":"7890"}',
    );
    expect(connectionStatus(t, service(key({ account: null, hint: null }))).text).toBe(
      "extensions.connections.connected",
    );
  });

  test("a missing key waits on someone, in words for where it is said", () => {
    const missing = (place?: "dialog" | "row" | "phone") => connectionStatus(t, service(null), place ? { place } : {});
    expect(missing()).toEqual({ text: "extensions.connections.notConnected", tone: "warning", icon: "key" });
    expect(missing("row").text).toBe("extensions.connections.needsKey");
    // On the phone, who manages credentials adds it on the web in this version.
    expect(missing("phone").text).toBe("extensions.connections.adminOnWeb");
  });

  test("refused or expired is danger; an account to confirm waits on someone, whatever its status", () => {
    expect(connectionStatus(t, service(key({ status: "expired" })))).toEqual({
      text: "extensions.connections.expired",
      tone: "danger",
      icon: "alert",
    });
    expect(connectionStatus(t, service(key({ status: "needs_reconnect" })))).toEqual({
      text: "extensions.connections.needsReconnect",
      tone: "danger",
      icon: "alert",
    });
    expect(connectionStatus(t, service(key({ status: "needs_reconnect", pendingAccount: "octo-2" })))).toEqual({
      text: 'extensions.connections.accountChanged{"account":"octo-2"}',
      tone: "warning",
      icon: "alert",
    });
  });

  test("a public service needs no key: neutral", () => {
    expect(connectionStatus(t, service(null, { workspace: null }))).toEqual({
      text: "extensions.connections.noKeyNeeded",
      tone: "neutral",
      icon: "globe",
    });
  });

  test("an install's row speaks only of what waits on someone", () => {
    expect(connectionNeedsSomeone(service(null))).toBe(true);
    expect(connectionNeedsSomeone(service(key({ status: "expired" })))).toBe(true);
    expect(connectionNeedsSomeone(service(key({ status: "needs_reconnect" })))).toBe(true);
    expect(connectionNeedsSomeone(service(key({ pendingAccount: "octo-2" })))).toBe(true);
    expect(connectionNeedsSomeone(service(key()))).toBe(false);
    expect(connectionNeedsSomeone(service(null, { workspace: null }))).toBe(false);
  });
});

describe("a notice about a key (ADR 0276 §3B.8)", () => {
  const notice = (reason: string, text?: string): Pick<AppNotification, "kind" | "latest" | "source"> => ({
    kind: "extension_credential",
    latest: { reason, title: "GitHub", ...(text === undefined ? {} : { text }) },
    source: { extensionId: "ext-1", label: "Builds" },
  });

  test("each reason in the person's words, naming the service and the extension", () => {
    for (const reason of ["refused", "refresh_failed", "expired", "changed"])
      expect(extensionCredentialLine(t, "en", notice(reason))).toBe(
        `notifications.extension_credential.${reason}{"service":"GitHub","extension":"Builds","account":"","date":""}`,
      );
    expect(extensionCredentialLine(t, "en", notice("account_changed", "octo-2"))).toBe(
      'notifications.extension_credential.account_changed{"service":"GitHub","extension":"Builds","account":"octo-2","date":""}',
    );
  });

  test("an expiry's day in the person's calendar; an unknown reason reads as refused; other notices aren't it", () => {
    const soon = extensionCredentialLine(t, "pt-BR", notice("expires_soon", "2026-12-08T00:00:00.000Z")) ?? "";
    expect(soon).toStartWith("notifications.extension_credential.expires_soon");
    expect(soon).not.toContain("2026-12-08T");
    expect(extensionCredentialLine(t, "en", notice("whatever"))).toStartWith(
      "notifications.extension_credential.refused",
    );
    expect(extensionCredentialLine(t, "en", { ...notice("refused"), kind: "mention" })).toBeNull();
  });

  test("it opens Settings › Extensions", () => {
    const n = { ...notice("refused"), id: "n1" } as unknown as AppNotification;
    expect(openTarget(n)).toEqual({ to: "/org/$orgId/settings/$section", params: { section: "extensions" } });
  });
});

describe("the Vault changed (ADR 0276 §3B.9)", () => {
  test("every install's services read their state again; the Vault's own handler still runs", () => {
    const qc = new QueryClient();
    const connections = ["org", "org-1", "extensions", "connections", "ext-1", "pt-BR"];
    const list = ["org", "org-1", "extensions", "list", "pt-BR"];
    qc.setQueryData(connections, []);
    qc.setQueryData(list, []);
    expect(applyExtensionEvent(qc, "org-1", { type: "vault.changed" })).toBe(false);
    expect(qc.getQueryState(connections)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(list)?.isInvalidated).toBe(false);
  });
});
