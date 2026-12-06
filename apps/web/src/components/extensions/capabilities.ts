import type { ExtensionConnectionInfo, ExtensionTableInfo } from "@agenteschat/client";
import type { TFunction } from "i18next";

/**
 * What an extension may do, in the person's words (ADR 0275 §3): the change codes an update asks consent for
 * (`capabilityChanges` in the Ato package) and its data operations (`deals.delete`), with its tables' names in their
 * language. A code this build doesn't know is shown as it is, never hidden: the person still sees that something new is
 * asked.
 */

export const OPS = ["insert", "update", "delete"] as const;
export type TableOp = { table: string; op: (typeof OPS)[number] };

/** `deals.delete` → its table and operation; null for anything else. */
export function splitOp(s: string): TableOp | null {
  const dot = s.lastIndexOf(".");
  if (dot <= 0) return null;
  const op = s.slice(dot + 1);
  return (OPS as readonly string[]).includes(op) ? { table: s.slice(0, dot), op: op as TableOp["op"] } : null;
}

const tableOf = (tables: readonly ExtensionTableInfo[], name: string) => tables.find((x) => x.name === name);

/** An operation as an action on one of its items: "Excluir negócio". */
export function opText(t: TFunction, w: TableOp, tables: readonly ExtensionTableInfo[]): string {
  return t(`extensions.change.op.${w.op}`, { item: tableOf(tables, w.table)?.item ?? w.table });
}

/** One change code an update asks consent for, as a sentence. */
export function changeText(
  t: TFunction,
  code: string,
  tables: readonly ExtensionTableInfo[],
  connections: readonly ExtensionConnectionInfo[] = [],
): string {
  const colon = code.indexOf(":");
  const kind = colon < 0 ? code : code.slice(0, colon);
  const arg = colon < 0 ? "" : code.slice(colon + 1);
  const table = tableOf(tables, arg)?.label ?? arg;
  if (kind.startsWith("connection")) return connectionChangeText(t, kind, arg, connections) ?? code;
  switch (kind) {
    case "links":
      return t("extensions.change.links");
    case "ask":
      return t("extensions.change.ask");
    case "agentRuns":
      return t("extensions.change.agentRuns");
    case "videos":
      return t("extensions.change.videos");
    case "embeds":
      return t("extensions.change.embeds");
    case "table":
      // A content table comes with its records, read only (ADR 0275 §12): nothing is kept in the workspace.
      return tableOf(tables, arg)?.content != null
        ? t("extensions.change.contentTable", { table })
        : t("extensions.change.table", { table });
    case "agents.read":
      return t("extensions.change.agentsRead", { table });
    case "agents.write":
      return t("extensions.change.agentsWrite", { table });
    case "agents.delete":
      return t("extensions.change.agentsDelete", { table });
    case "writes": {
      const w = splitOp(arg);
      return w ? t("extensions.change.writes", { what: opText(t, w, tables) }) : code;
    }
    case "unsensitive": {
      const w = splitOp(arg);
      return w ? t("extensions.change.unsensitive", { what: opText(t, w, tables) }) : code;
    }
    default:
      return code;
  }
}

/**
 * An outside service's change code (ADR 0276 §3.10) with its host and the call's label: `connection:github`,
 * `connection.write:github.rerun`. Null for a code this build doesn't know.
 */
function connectionChangeText(
  t: TFunction,
  kind: string,
  arg: string,
  connections: readonly ExtensionConnectionInfo[],
): string | null {
  const dot = arg.indexOf(".");
  const name = dot < 0 ? arg : arg.slice(0, dot);
  const callName = dot < 0 ? "" : arg.slice(dot + 1);
  const c = connections.find((x) => x.name === name);
  const host = c ? reachedHost(t, c) : name;
  const service = c?.label ?? name;
  const call =
    [...(c?.reads ?? []), ...(c?.writes ?? [])].find((x) => x.name === callName)?.label ?? (callName || name);
  switch (kind) {
    case "connection":
      return t("extensions.change.connection", { host });
    case "connection.identity":
      return t("extensions.change.connectionIdentity", { host });
    case "connection.credentials":
      return t("extensions.change.connectionCredentials", { service });
    case "connection.person":
      return t("extensions.change.connectionPerson", { service });
    case "connection.write":
      return t("extensions.change.connectionWrite", { host, call });
    case "connection.sensitive":
      return t("extensions.change.connectionSensitive", { host, call });
    case "connection.agents":
      return t("extensions.change.connectionAgents", { host, call });
    default:
      return null;
  }
}

/** Where a service is: its host, or the address the workspace chooses (under a parent, when it says one). */
export function reachedHost(t: TFunction, c: Pick<ExtensionConnectionInfo, "host" | "under">): string {
  if (c.host) return c.host;
  return c.under
    ? t("extensions.review.connections.chosenUnder", { parent: c.under })
    : t("extensions.review.connections.chosen");
}

/** Calls by their labels: a write that asks a person first says so ("Run again (asks first)"). */
export function callLabels(t: TFunction, calls: readonly { label: string; sensitive?: boolean }[]): string[] {
  return calls.map((x) => (x.sensitive ? t("extensions.review.connections.asksFirst", { call: x.label }) : x.label));
}

/** Calls by their labels, joined (`callLabels`). */
export function callNames(
  t: TFunction,
  calls: readonly { label: string; sensitive?: boolean }[],
  list: (items: string[]) => string,
): string {
  return list(callLabels(t, calls));
}

/**
 * What the install review says about one outside service under its head line (ADR 0276 §3A.8, §7.3), line by line:
 * what will be asked for and by whom, who learns who is asking, what it reads, changes and sends. Agents' calls are
 * in the review's agents part, with the tables'.
 */
export function connectionLines(t: TFunction, c: ExtensionConnectionInfo, list: (items: string[]) => string): string[] {
  const service = c.label;
  const host = reachedHost(t, c);
  const lines: string[] = [];
  const inAddress = c.queryKey ? ` ${t("extensions.review.connections.inAddress")}` : "";
  if (c.asks.workspace === "paste")
    lines.push(
      `${t(c.password ? "extensions.review.connections.askWorkspacePassword" : "extensions.review.connections.askWorkspaceKey", { service })}${inAddress}`,
    );
  else if (c.asks.workspace === "oauth")
    lines.push(t("extensions.review.connections.askWorkspaceAccount", { service }));
  if (c.asks.person === "paste" || c.asks.person === "oauth")
    lines.push(t("extensions.review.connections.askPersonAccount", { service }));
  else if (c.asks.person === "link")
    lines.push(t("extensions.review.connections.askPersonLink", { service, page: c.link?.personPage ?? host }));
  else if (c.asks.person === "statement") lines.push(t("extensions.review.connections.askPersonStatement", { host }));
  if (!c.asks.workspace && !c.asks.person) lines.push(t("extensions.review.connections.noKey"));
  if (c.fallback) lines.push(t("extensions.review.connections.fallback"));
  if (c.link) lines.push(t("extensions.review.connections.link", { host }));
  if (c.identity)
    lines.push(
      c.shares.length > 0
        ? t("extensions.review.connections.identityShares", {
            host,
            details: list(c.shares.map((s) => t(`extensions.review.connections.share.${s}`))),
          })
        : t("extensions.review.connections.identity", { host }),
    );
  if (c.reads.length > 0) lines.push(t("extensions.review.connections.reads", { calls: callNames(t, c.reads, list) }));
  if (c.writes.length > 0)
    lines.push(t("extensions.review.connections.writes", { calls: callNames(t, c.writes, list) }));
  if (c.sends.length > 0) lines.push(t("extensions.review.connections.sends", { params: list(c.sends) }));
  return lines;
}
