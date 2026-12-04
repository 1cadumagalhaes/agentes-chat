import { join } from "node:path";
import { type Bundle, readPackage, translationsOf } from "../src/bundle";
import { packageAuthor, readContent } from "../src/content";
import type { ViewParams } from "../src/expr";
import { localeChain } from "../src/i18n";
import { issueLine } from "../src/issues";
import type { RFrame, RNode } from "../src/nodes";
import { AtoController } from "../src/runtime";
import type { AtoRecord } from "../src/schema";
import { EXAMPLES, type MemoryHost, readFolder, settle } from "./helpers";

/** What the tests of the expenses, projects and knowledge examples share: reading one, its content, its screens. */

export function example(name: string): Bundle {
  const read = readPackage(readFolder(join(EXAMPLES, name)));
  if (!read.ok) throw new Error(read.issues.map(issueLine).join("\n"));
  return read.bundle;
}

const INSTALLED = "2026-11-01T09:00:00.000Z";

/**
 * A content table's records as the server serves them to a person reading `locale`: their keys as ids, the install's
 * times, the package as author, newest first (seeded from the file's last record).
 */
export function contentOf(bundle: Bundle, table: string, locale = "en"): AtoRecord[] {
  const tr = translationsOf(bundle);
  const chain = localeChain([locale], Object.keys(bundle.locales), tr.defaultLocale);
  const author = packageAuthor(bundle.manifest.id);
  return (bundle.content?.[table] ?? [])
    .map((c) => ({
      id: c.id,
      createdAt: INSTALLED,
      updatedAt: INSTALLED,
      createdBy: author,
      updatedBy: author,
      ...readContent(c, tr, chain),
    }))
    .reverse();
}

/** Lets a write's re-read land: the runtime reads a table's queries again a moment after writing to it. */
export const reread = async () => {
  await new Promise((resolve) => setTimeout(resolve, 220));
  await settle();
};

export const top = (c: AtoController): RFrame => c.getSnapshot().at(-1) as RFrame;

/** Every node of a type in a drawn tree, in the order they are drawn (tabs' hidden panels left out). */
export function findAll<T extends RNode["type"]>(node: RNode | null, type: T, out: Extract<RNode, { type: T }>[] = []) {
  if (!node) return out;
  if (node.type === type) out.push(node as Extract<RNode, { type: T }>);
  for (const v of Object.values(node)) {
    for (const k of Array.isArray(v) ? v : [v]) {
      if (k && typeof k === "object" && "type" in k && "key" in k) findAll(k as RNode, type, out);
    }
  }
  return out;
}

/** The one node of a type that `pick` accepts, or a failure naming what was there. */
export function one<T extends RNode["type"]>(
  c: AtoController,
  type: T,
  pick: (n: Extract<RNode, { type: T }>) => boolean = () => true,
): Extract<RNode, { type: T }> {
  const found = findAll(top(c).root, type).filter(pick);
  if (found.length !== 1) throw new Error(`expected one ${type}, found ${found.length} in ${top(c).view}`);
  return found[0] as Extract<RNode, { type: T }>;
}

/** A button of the top frame by its words, among the page's actions and its children. */
export function button(c: AtoController, label: string) {
  return one(c, "Button", (b) => b.label === label);
}

/** A menu item of the top frame by its words. */
export function menuItem(c: AtoController, label: string) {
  for (const m of findAll(top(c).root, "Menu")) {
    const item = m.items.find((i) => i.label === label);
    if (item) return item;
  }
  throw new Error(`no menu item "${label}" in ${top(c).view}`);
}

/** People and agents by id, as the workspace's directory names them. */
export function withNames(m: MemoryHost, names: Record<string, string>, locale = "en") {
  return {
    ...m.host,
    locales: [locale],
    directory: { name: (id: string) => names[id] ?? null },
  };
}

/**
 * Opens every entry in both languages and gathers the formulas that went wrong; each screen must also finish loading
 * and draw something.
 */
export async function drawEverything(
  bundle: () => Bundle,
  seed: (locale: string) => MemoryHost,
  names: Record<string, string>,
  entries: { view: string; params?: ViewParams }[],
): Promise<string[]> {
  const errors: string[] = [];
  for (const locale of ["en", "pt-BR"]) {
    const m = seed(locale);
    for (const entry of entries) {
      const c = new AtoController(
        bundle(),
        {
          ...withNames(m, names, locale),
          onFormulaError: (error, source) => errors.push(`${locale} ${entry.view}: ${source}: ${String(error)}`),
        },
        entry,
      );
      await settle();
      if (top(c).loading) errors.push(`${locale} ${entry.view}: still loading`);
      if (!top(c).root) errors.push(`${locale} ${entry.view}: nothing drawn`);
      // Each tab draws only while it is open: open them one by one.
      for (const tab of findAll(top(c).root, "Tabs")[0]?.tabs ?? []) {
        findAll(top(c).root, "Tabs")[0]?.select(tab.id);
        await settle();
        if (!findAll(top(c).root, "Tabs")[0]?.children.length)
          errors.push(`${locale} ${entry.view}: tab ${tab.id} empty`);
      }
      c.dispose();
    }
  }
  return errors;
}
