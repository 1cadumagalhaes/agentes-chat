import type { ExtensionTableInfo } from "@agenteschat/client";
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
export function changeText(t: TFunction, code: string, tables: readonly ExtensionTableInfo[]): string {
  const colon = code.indexOf(":");
  const kind = colon < 0 ? code : code.slice(0, colon);
  const arg = colon < 0 ? "" : code.slice(colon + 1);
  const table = tableOf(tables, arg)?.label ?? arg;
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
