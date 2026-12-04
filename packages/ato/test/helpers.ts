import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { PackageFile } from "../src/bundle";

export const EXAMPLES = join(import.meta.dir, "../../../examples/extensions");

/** Every file under `dir`, as a package's files. */
export function readFolder(dir: string): PackageFile[] {
  const out: PackageFile[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push({ path: relative(dir, p).split("\\").join("/"), bytes: new Uint8Array(readFileSync(p)) });
    }
  };
  walk(dir);
  return out;
}

const encoder = new TextEncoder();

/** A package from JSON values and texts by path. */
export function files(entries: Record<string, unknown>): PackageFile[] {
  return Object.entries(entries).map(([path, v]) => ({
    path,
    bytes: encoder.encode(typeof v === "string" ? v : JSON.stringify(v)),
  }));
}

export const MANIFEST = {
  ato: "2026-12",
  id: "acme.notes",
  version: "1.0.0",
  name: "Notes",
  publisher: { name: "Acme" },
  pages: [{ view: "home", label: "Notes" }],
};

export const SCHEMA = {
  ato: "2026-12",
  tables: {
    notes: {
      label: "Notes",
      item: "Note",
      title: "title",
      fields: {
        title: { type: "text", label: "Title", required: true },
        done: { type: "boolean", label: "Done", default: false },
        stage: {
          type: "choice",
          label: "Stage",
          default: "todo",
          options: [
            { id: "todo", label: "To do" },
            { id: "done", label: "Done", tone: "success" },
          ],
        },
      },
    },
  },
};

export const view = (root: unknown, extra: Record<string, unknown> = {}) => ({ ato: "2026-12", ...extra, root });
