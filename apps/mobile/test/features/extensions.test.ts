import { describe, expect, test } from "bun:test";
import {
  ATO_ICONS,
  type AtoRecord,
  localeChain,
  type PackageFile,
  type Presentation,
  packageAuthor,
  readContent,
  readPackage,
  translationsOf,
} from "@agenteschat/ato";
import {
  AtoController,
  type AtoHost,
  type RButton,
  type RChart,
  type RFrame,
  type RMenu,
  type RNode,
  type RStack,
  type RTable,
  type RValue,
  type RVideo,
} from "@agenteschat/ato/runtime";
import { askTarget, chartIsEmpty, videoNote } from "@agenteschat/client/lib/extensions";
import { resources } from "@agenteschat/i18n";
import i18next from "i18next";
import { dropHeldAsk, heldAskFor, holdAsk } from "../../src/features/extensions/held-ask";
import {
  askCandidates,
  atoIcon,
  barOf,
  DATE_MONTHS,
  dayChoicesOf,
  dayOf,
  EXTENSION_ICON,
  extensionHref,
  grantDraft,
  grantHref,
  holdsFields,
  installActions,
  isToolbar,
  menuItems,
  momentOf,
  monthChoices,
  nextToPresent,
  optionKey,
  partsOf,
  routeOfFrame,
  rowTone,
  staysRow,
  tableRows,
  timeChoices,
  valueText,
} from "../../src/features/extensions/logic";
import { ICONS } from "../../src/ui/icons.data";
import { MATERIAL_NAMES } from "../../src/ui/icons.material.names";
import { SF_SYMBOLS } from "../../src/ui/icons.sf";

/** An extension's screens on the phone (ADR 0275 §8): what decides without drawing. */

const WORDS = { yes: "Yes", no: "No", unknownPerson: "Someone", unknownAgent: "An agent" };
const none = () => {};

const text = (t: string): RValue => ({ kind: "text", text: t });
const status = (t: string, tone: "success" | "warning" | "danger" | "neutral" | "info"): RValue => ({
  kind: "status",
  text: t,
  tone,
});
const button = (key: string, over: Partial<RButton> = {}): RButton => ({
  type: "Button",
  key,
  label: key,
  icon: null,
  variant: "secondary",
  disabled: false,
  busy: false,
  press: none,
  ...over,
});
const stack = (direction: RStack["direction"], children: RNode[]): RStack => ({
  type: "Stack",
  key: "s",
  direction,
  gap: "medium",
  align: "start",
  justify: "start",
  wrap: false,
  children,
});
const node = (type: string, over: object = {}) => ({ type, key: type, ...over }) as unknown as RNode;
const frame = (id: string, presentation: Presentation): RFrame => ({
  id,
  view: "v",
  presentation,
  title: id,
  loading: false,
  error: null,
  retry: none,
  refresh: async () => {},
  close: none,
  root: null,
});

describe("icons and tones", () => {
  test("every icon a package may name is one of ours, with the system's symbol on both phones", () => {
    for (const name of ATO_ICONS) {
      const icon = atoIcon(name);
      expect({ name, ours: icon in ICONS }).toEqual({ name, ours: true });
      expect({ name, sf: SF_SYMBOLS[icon] !== undefined, material: MATERIAL_NAMES[icon] !== undefined }).toEqual({
        name,
        sf: true,
        material: true,
      });
    }
  });

  test("a name this build doesn't know, none, or one off the object's prototype is the extension's mark", () => {
    expect(atoIcon("rocket")).toBe(EXTENSION_ICON);
    expect(atoIcon(null)).toBe(EXTENSION_ICON);
    expect(atoIcon(undefined)).toBe(EXTENSION_ICON);
    expect(atoIcon("constructor")).toBe(EXTENSION_ICON);
    expect(atoIcon("__proto__")).toBe(EXTENSION_ICON);
    expect(atoIcon("rocket", "mail")).toBe("mail");
    expect(atoIcon("board")).toBe("board");
  });

  test("a tone's color in a row's value; a neutral one stays the value's quiet color", () => {
    expect(rowTone("success")).toBe("ok");
    expect(rowTone("danger")).toBe("danger");
    expect(rowTone("warning")).toBe("warn");
    expect(rowTone("info")).toBe("info");
    expect(rowTone("neutral")).toBeUndefined();
    expect(rowTone(null)).toBeUndefined();
  });
});

describe("values", () => {
  test("each kind as one line; nothing for an empty one or blank text", () => {
    expect(valueText({ kind: "empty" }, WORDS)).toBeNull();
    expect(valueText(text("  "), WORDS)).toBeNull();
    expect(valueText(text("Acme"), WORDS)).toBe("Acme");
    expect(valueText(status("Won", "success"), WORDS)).toBe("Won");
    expect(valueText({ kind: "person", id: "u1", name: "Ana Souza", agent: false }, WORDS)).toBe("Ana Souza");
    expect(valueText({ kind: "person", id: "u1", name: null, agent: false }, WORDS)).toBe("Someone");
    expect(valueText({ kind: "person", id: "a1", name: null, agent: true }, WORDS)).toBe("An agent");
    expect(valueText({ kind: "link", text: "acme.com", href: "https://acme.com", open: none }, WORDS)).toBe("acme.com");
    expect(valueText({ kind: "boolean", value: true }, WORDS)).toBe("Yes");
    expect(valueText({ kind: "boolean", value: false }, WORDS)).toBe("No");
  });

  test("an option's key for any plain value, null when none holds it", () => {
    const options = [
      { key: "0", value: 1, label: "One" },
      { key: "1", value: "a", label: "A" },
      { key: "2", value: null, label: "None" },
      { key: "3", value: { x: 1 }, label: "X" },
    ];
    expect(optionKey(options, 1)).toBe("0");
    expect(optionKey(options, "a")).toBe("1");
    expect(optionKey(options, undefined)).toBe("2");
    expect(optionKey(options, { x: 1 })).toBe("3");
    expect(optionKey(options, "1")).toBeNull();
  });
});

describe("collections on a phone", () => {
  test("a table's rows as list rows: the first column the title, a status at the end, the rest on one line", () => {
    const press = () => {};
    const table: RTable = {
      type: "Table",
      key: "t",
      columns: [
        { key: "name", label: "Name", align: "start" },
        { key: "owner", label: "Owner", align: "start" },
        { key: "stage", label: "Stage", align: "start" },
        { key: "amount", label: "Amount", align: "end" },
      ],
      rows: [
        {
          key: "d1",
          cells: [text("Acme"), text("Bruno Lima"), status("Won", "success"), text("R$ 1.200")],
          press,
        },
        { key: "d2", cells: [{ kind: "empty" }, { kind: "empty" }, status("Open", "neutral"), text("")], press: null },
      ],
      empty: null,
    };
    expect(tableRows(table, WORDS)).toEqual([
      { key: "d1", title: "Acme", sub: "Bruno Lima · R$ 1.200", end: { text: "Won", tone: "ok" }, press },
      { key: "d2", title: "—", sub: null, end: { text: "Open", tone: undefined }, press: null },
    ]);
  });

  test("with no status, an amount (a column aligned to the end) is the row's end", () => {
    const table: RTable = {
      type: "Table",
      key: "t",
      columns: [
        { key: "name", label: "Name", align: "start" },
        { key: "amount", label: "Amount", align: "end" },
        { key: "city", label: "City", align: "start" },
      ],
      rows: [{ key: "r", cells: [text("Acme"), text("R$ 90"), text("Recife")], press: null }],
      empty: null,
    };
    expect(tableRows(table, WORDS)[0]).toMatchObject({ sub: "Recife", end: { text: "R$ 90", tone: undefined } });
  });

  test("a toolbar's controls stand one under the other; small things stay a row", () => {
    const search = node("SearchField");
    expect(isToolbar(stack("horizontal", [search, button("New")]))).toBe(true);
    expect(isToolbar(stack("vertical", [search]))).toBe(false);
    expect(staysRow(stack("horizontal", [node("Text"), node("Status"), button("Edit")]))).toBe(true);
    expect(staysRow(stack("horizontal", [node("Text"), node("Toggle")]))).toBe(false);
    expect(staysRow(stack("horizontal", [node("Table")]))).toBe(false);
    expect(staysRow(stack("vertical", [node("Text")]))).toBe(false);
  });

  test("a screen holds fields when a form or a reply is anywhere in it", () => {
    const form = node("Form");
    const page = (children: RNode[], actions: RNode[] = []) => node("Page", { children, actions });
    const section = (children: RNode[]) => node("Section", { children, actions: [] });
    expect(holdsFields(null)).toBe(false);
    expect(holdsFields(page([node("Text")]))).toBe(false);
    expect(holdsFields(page([section([stack("vertical", [form])])]))).toBe(true);
    expect(holdsFields(page([node("Split", { main: node("Thread"), side: node("Composer") })]))).toBe(true);
    expect(holdsFields(page([node("Tabs", { children: [form] })]))).toBe(true);
    expect(holdsFields(page([], [form]))).toBe(true);
  });
});

describe("content that came with the package (ADR 0275 §12)", () => {
  const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const files: Record<string, unknown> = {
    "extension.json": {
      ato: "2026-12",
      id: "acme.faq",
      version: "1.0.0",
      name: "FAQ",
      publisher: { name: "Acme" },
      pages: [{ view: "home", label: "FAQ" }],
    },
    "data/schema.json": {
      ato: "2026-12",
      tables: {
        answers: {
          label: "Answers",
          item: "Answer",
          title: "question",
          content: true,
          fields: {
            question: { type: "text", label: "Question", required: true },
            topic: { type: "choice", label: "Topic", options: [{ id: "billing", label: "Billing", tone: "info" }] },
          },
        },
      },
    },
    "data/content/answers.json": [{ id: "refunds", question: { t: "q.refunds" }, topic: "billing" }],
    "locales/en.json": { "q.refunds": "How do refunds work?" },
    "locales/pt-BR.json": { "q.refunds": "Como funcionam os reembolsos?" },
    "views/home.json": {
      ato: "2026-12",
      data: { answers: { from: "answers" } },
      root: {
        type: "Page",
        title: "FAQ",
        children: [
          {
            type: "Table",
            items: "=data.answers",
            table: "answers",
            columns: [{ field: "question" }, { field: "createdBy" }, { field: "topic" }],
          },
          { type: "List", items: "=data.answers", title: "=item.question", leading: { person: "=item.createdBy" } },
        ],
      },
    },
  };
  const read = readPackage(Object.entries(files).map(([path, v]): PackageFile => ({ path, bytes: json(v) })));
  if (!read.ok) throw new Error(JSON.stringify(read.issues));
  const bundle = read.bundle;

  /** The screen as the phone gets it, its records as the server serves them in `locale`. */
  async function drawn(locale: string) {
    const tr = translationsOf(bundle);
    const chain = localeChain([locale], Object.keys(bundle.locales), tr.defaultLocale);
    const by = packageAuthor("acme.faq");
    const at = "2026-12-01T09:00:00.000Z";
    const rows: AtoRecord[] = (bundle.content?.answers ?? []).map((c) => ({
      id: c.id,
      createdAt: at,
      updatedAt: at,
      createdBy: by,
      updatedBy: by,
      ...readContent(c, tr, chain),
    }));
    const host: AtoHost = {
      locales: [locale],
      user: { id: "u1", name: "Ana" },
      directory: { name: () => null },
      query: async () => ({ rows }),
      write: async () => {
        throw new Error("nothing writes content");
      },
      confirm: async () => false,
      toast: none,
      failed: none,
      openLink: none,
      copy: async () => {},
      ask: async () => false,
    };
    const c = new AtoController(bundle, host, { view: "home" });
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    const page = c.getSnapshot().at(-1)?.root as Extract<RNode, { type: "Page" }>;
    c.dispose();
    return page.children as [RTable, Extract<RNode, { type: "List" }>];
  }

  test("a table of it reads as list rows in the person's language, with nobody as its author", async () => {
    const [table, list] = await drawn("pt-BR");
    // The package is no one: no "Someone" for its author, only the question and its topic at the row's end.
    expect(tableRows(table, WORDS)).toEqual([
      {
        key: expect.any(String),
        title: "Como funcionam os reembolsos?",
        sub: null,
        end: expect.objectContaining({ text: "Billing" }),
        press: null,
      },
    ]);
    expect(list.rows.map((r) => [r.title, r.leading])).toEqual([["Como funcionam os reembolsos?", null]]);
    const [english] = await drawn("en");
    expect(tableRows(english, WORDS)[0]?.title).toBe("How do refunds work?");
  });
});

describe("the page's buttons in the bar", () => {
  test("the main one first (its icon, or its words), every other button and each menu's choices in one menu", () => {
    const create = button("New deal", { variant: "primary", icon: "plus" });
    const exportCsv = button("Export", { busy: true });
    const menu: RMenu = {
      type: "Menu",
      key: "m",
      label: null,
      icon: "more",
      items: [
        { key: "a", label: "Archive", icon: "archive", tone: "neutral", press: none },
        { key: "d", label: "Delete", icon: null, tone: "danger", press: none },
      ],
    };
    const segmented = node("Segmented");
    const bar = barOf([exportCsv, segmented, create, menu]);
    expect(bar.main).toMatchObject({ key: "New deal", icon: "plus", danger: false, disabled: false });
    expect(bar.more.map((i) => [i.key, i.icon, i.danger, i.disabled])).toEqual([
      ["Export", null, false, true],
      ["a", "archive", false, false],
      ["d", null, true, false],
    ]);
    expect(bar.inline).toEqual([segmented]);
    expect(menuItems(menu).map((i) => i.label)).toEqual(["Archive", "Delete"]);
  });

  test("with no primary button the first one leads; with none, nothing does", () => {
    expect(barOf([button("One"), button("Two")]).main?.key).toBe("One");
    expect(barOf([node("Select")]).main).toBeNull();
  });
});

describe("asking an agent", () => {
  const agents = new Map([
    ["a-hand", { id: "a-hand", name: "Helper", talks: true }],
    ["a-intake", { id: "a-intake", name: "Intake", talks: true }],
    ["a-quiet", { id: "a-quiet", name: "Archive", talks: false }],
  ]);
  const writes = (a: { talks: boolean }) => a.talks;

  test("only agents the person may write to, by their names in the app; one no longer in the workspace is out", () => {
    const granted = [
      { agentId: "a-intake", level: "read" as const },
      { agentId: "a-quiet", level: "write" as const },
      { agentId: "a-gone", level: "write" as const },
    ];
    expect(askCandidates(granted, agents, writes)).toEqual([{ agentId: "a-intake", level: "read", name: "Intake" }]);
  });

  test("the words go to an agent that can read the records, else to the right hand, which can't yet", () => {
    const levels = askCandidates([{ agentId: "a-intake", level: "read" }], agents, writes);
    expect(askTarget({ named: null, current: null, rightHand: "a-hand", levels })).toEqual({
      agentId: "a-intake",
      hasAccess: true,
    });
    expect(askTarget({ named: null, current: null, rightHand: "a-hand", levels: [] })).toEqual({
      agentId: "a-hand",
      hasAccess: false,
    });
  });
});

describe("giving the agent access first", () => {
  const draft = (over: Partial<Parameters<typeof grantDraft>[0]> = {}) =>
    grantDraft({
      agentLevels: ["read", "write"],
      saved: "none",
      picked: null,
      mayGrant: true,
      hasWords: true,
      ...over,
    });

  test("Give access opens the extension's agents screen for that agent, its id in the address and no words", () => {
    expect(grantHref("e1", "a-hand")).toEqual({
      pathname: "/settings/extensions/[id]",
      params: { id: "e1", agent: "a-hand" },
    });
  });

  test("the agent comes on the list at the level that reads, and Save gives it", () => {
    expect(draft()).toEqual({ level: "read", saves: true });
    // Tables that let agents only write: that level reads too.
    expect(draft({ agentLevels: ["write"] })).toEqual({ level: "write", saves: true });
  });

  test("the level the person picks is the one Save sends; none sends nothing and the words don't go", () => {
    expect(draft({ picked: "write" })).toEqual({ level: "write", saves: true });
    expect(draft({ picked: "none" })).toEqual({ level: "none", saves: false });
  });

  test("an agent that reads already keeps its level, and Save only goes on with the words", () => {
    expect(draft({ saved: "write" })).toEqual({ level: "write", saves: true });
    expect(draft({ saved: "write", hasWords: false })).toEqual({ level: "write", saves: false });
  });

  test("nothing for who may not change that agent, nor for a package that gives agents nothing", () => {
    expect(draft({ mayGrant: false })).toBeNull();
    expect(draft({ agentLevels: [] })).toBeNull();
  });

  test("the words wait in memory for that extension and agent alone, one at a time, until the screen drops them", () => {
    holdAsk({ extensionId: "e1", agentId: "a-hand", text: "Summarize the open deals" });
    expect(heldAskFor("e1", "a-hand")).toBe("Summarize the open deals");
    expect(heldAskFor("e1", "a-intake")).toBeNull();
    expect(heldAskFor("e2", "a-hand")).toBeNull();
    expect(heldAskFor("e1", undefined)).toBeNull();
    holdAsk({ extensionId: "e1", agentId: "a-intake", text: "Who applied today?" });
    expect(heldAskFor("e1", "a-hand")).toBeNull();
    // Another screen going drops nothing of this one's.
    dropHeldAsk("e1", "a-hand");
    expect(heldAskFor("e1", "a-intake")).toBe("Who applied today?");
    dropHeldAsk("e1", "a-intake");
    expect(heldAskFor("e1", "a-intake")).toBeNull();
  });
});

describe("an install's actions in Settings › Extensions", () => {
  const install = (over: { status?: "active" | "disabled"; pages?: number; agentLevels?: string[] } = {}) => ({
    status: over.status ?? "active",
    pages: Array.from({ length: over.pages ?? 1 }, (_, i) => ({ view: `v${i}` })),
    agentLevels: over.agentLevels ?? ["read", "write"],
  });
  const all = { grant: true, manage: true };

  test("who manages connectors and agents: its page, its agents, update, turn off or on and remove, in that order", () => {
    expect(installActions(install(), all)).toEqual(["open", "agents", "update", "turn", "remove"]);
    // Off, its page and its agents wait until it is back on.
    expect(installActions(install({ status: "disabled" }), all)).toEqual(["update", "turn", "remove"]);
    // A package that gives agents nothing has no agents to choose.
    expect(installActions(install({ agentLevels: [] }), all)).toEqual(["open", "update", "turn", "remove"]);
  });

  test("who opens it for its services' keys alone (ADR 0276 §7.4): its page at most, and nothing to press without one", () => {
    const keysOnly = { grant: false, manage: false };
    expect(installActions(install(), keysOnly)).toEqual(["open"]);
    expect(installActions(install({ pages: 0 }), keysOnly)).toEqual([]);
    expect(installActions(install({ status: "disabled" }), keysOnly)).toEqual([]);
    // Managing agents adds choosing its agents, still without updating, turning off or removing.
    expect(installActions(install(), { grant: true, manage: false })).toEqual(["open", "agents"]);
  });
});

describe("frames over the page", () => {
  test("a sheet is a pushed screen, a dialog the system's sheet, and anything over a dialog a sheet too", () => {
    const frames = [frame("f1", "page"), frame("f2", "sheet"), frame("f3", "dialog"), frame("f4", "sheet")];
    expect(routeOfFrame(frames, 1)).toBe("push");
    expect(routeOfFrame(frames, 2)).toBe("sheet");
    expect(routeOfFrame(frames, 3)).toBe("sheet");
  });

  test("each screen presents the frame right over it, once", () => {
    const frames = [frame("f1", "page"), frame("f2", "sheet")];
    expect(nextToPresent(frames, 0, new Set())?.id).toBe("f2");
    expect(nextToPresent(frames, 0, new Set(["f2"]))).toBeNull();
    expect(nextToPresent(frames, 1, new Set())).toBeNull();
  });

  test("a view's address carries its params and its name only when it has them", () => {
    expect(extensionHref("e1", "deals")).toEqual({
      pathname: "/extension/[id]/[view]",
      params: { id: "e1", view: "deals" },
    });
    expect(extensionHref("e1", "deal", { dealId: "d1" }, "Deal")).toEqual({
      pathname: "/extension/[id]/[view]",
      params: { id: "e1", view: "deal", p: '{"dealId":"d1"}', t: "Deal" },
    });
  });
});

describe("dates in two steps", () => {
  const today = new Date(2026, 11, 4, 9);

  test("a day is a day the month has, at noon on the person's clock", () => {
    expect(dayOf("2026-02-28")?.getDate()).toBe(28);
    expect(dayOf("2026-02-28")?.getHours()).toBe(12);
    expect(dayOf("2026-02-31")).toBeNull();
    expect(dayOf("2026-13-01")).toBeNull();
    expect(dayOf("tomorrow")).toBeNull();
  });

  test("this month and the twelve after it, and first the month it holds when that one is earlier", () => {
    const months = monthChoices(today, null, "en");
    expect(months).toHaveLength(DATE_MONTHS);
    expect(months[0]).toEqual({ key: "2026-12", label: "December 2026" });
    expect(months.at(-1)?.key).toBe("2027-12");
    expect(
      monthChoices(today, "2026-03-15", "en")
        .map((m) => m.key)
        .slice(0, 2),
    ).toEqual(["2026-03", "2026-12"]);
    expect(monthChoices(today, "2027-02-01", "en")).toHaveLength(DATE_MONTHS);
    // Its name as an option starts in capitals, whatever case the language writes it in.
    expect(monthChoices(today, null, "pt-BR")[0]?.label).toMatch(/^Dezembro/);
  });

  test("a month's days, each with its weekday; nothing for a month that isn't one", () => {
    const days = dayChoicesOf("2026-02", "en");
    expect(days).toHaveLength(28);
    expect(days[0]?.key).toBe("2026-02-01");
    expect(days.at(-1)?.key).toBe("2026-02-28");
    expect(days[0]?.label).toContain("Feb");
    expect(dayChoicesOf("2028-02", "en")).toHaveLength(29);
    expect(dayChoicesOf("2026-13", "en")).toEqual([]);
    expect(dayChoicesOf("soon", "en")).toEqual([]);
  });

  test("every half hour, and the time it holds when it falls between them", () => {
    expect(timeChoices(null)).toHaveLength(48);
    expect(timeChoices(null).slice(0, 3)).toEqual(["00:00", "00:30", "01:00"]);
    const between = timeChoices("09:15");
    expect(between).toHaveLength(49);
    expect(between.slice(between.indexOf("09:00"), between.indexOf("09:00") + 3)).toEqual(["09:00", "09:15", "09:30"]);
  });

  test("a moment is its day and its time on the person's clock, and back", () => {
    const moment = momentOf("2026-12-03", "14:30");
    expect(moment).not.toBeNull();
    expect(partsOf(moment)).toEqual({ day: "2026-12-03", time: "14:30" });
    expect(momentOf("2026-02-31", "14:30")).toBeNull();
    expect(momentOf("2026-12-03", "2pm")).toBeNull();
    expect(partsOf("not a moment")).toBeNull();
    expect(partsOf(42)).toBeNull();
  });
});

describe("when there is nothing to draw (ADR 0275)", () => {
  const atoNodes = () =>
    Bun.file(new URL("../../src/features/extensions/AtoNodes.tsx", import.meta.url).pathname).text();
  /** A function's source in `code`, up to its closing brace. */
  const fn = (code: string, name: string) => {
    const at = code.indexOf(`function ${name}(`);
    return at < 0 ? "" : code.slice(at, code.indexOf("\n}\n", at));
  };
  const words = async (lng: string) => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng, fallbackLng: "en", resources });
    return i18n.t;
  };

  test("a chart with no items, or only zeros, is a quiet line in our words where it'd be, in every kind", async () => {
    const zeros = [
      { label: "Lead", value: 0 },
      { label: "Won", value: 0 },
    ];
    for (const kind of ["bars", "line", "rank", "funnel", "share"] as RChart["kind"][]) {
      const chart: RChart = {
        type: "Chart",
        key: "c",
        kind,
        title: "Deals",
        unit: null,
        moneyDigits: null,
        note: null,
        points: [],
      };
      expect(chartIsEmpty(chart)).toBe(true);
      expect(chartIsEmpty({ ...chart, points: zeros })).toBe(true);
      expect(chartIsEmpty({ ...chart, points: [...zeros, { label: "Lost", value: 2 }] })).toBe(false);
    }
    // The page's chart draws the app's empty line in its group instead of an empty box.
    const chartNode = fn(await atoNodes(), "ChartNode");
    expect(chartNode).toMatch(
      /const empty = chartIsEmpty\(node\);[\s\S]*empty \? \([\s\S]*<GroupedRow faint label=\{t\("extensions\.screen\.chartEmpty"\)\} labelLines=\{2\} \/>/,
    );
    expect((await words("pt-BR"))("extensions.screen.chartEmpty")).toBe("Ainda não há dados para mostrar.");
    expect((await words("en"))("extensions.screen.chartEmpty")).toBe("No data to show yet.");
  });

  test("an Empty is the screen's empty state only as a page's one part; elsewhere the app's empty line, no icon", async () => {
    const nodes = await atoNodes();
    const empty = fn(nodes, "EmptyNode");
    // Where it sits decides: the screen gives the key of the Empty that is its whole page (`pageEmptyKey`).
    expect(empty).toContain("useContext(PageEmpty) === node.key");
    expect(empty).toMatch(/<EmptyState\s+size="page"/);
    // Anywhere else the faint row an empty group shows, its button a row in the accent, as a list's "add" row.
    expect(empty).toContain("<GroupedRow faint label={node.title}");
    expect(empty).toContain("<GroupedRow accent label={button.label}");
    expect(empty).not.toContain("icon=");
    const screens = await Bun.file(
      new URL("../../src/features/extensions/ExtensionScreens.tsx", import.meta.url).pathname,
    ).text();
    expect(screens).toContain("<PageEmpty.Provider value={inline.length === 0 ? pageEmptyKey(frame) : null}>");
  });

  test("figures go two to a line in rows of their own, and on a phone a row's meta joins its small line", async () => {
    const nodes = await atoNodes();
    expect(fn(nodes, "StatsNode")).toContain("pairs.push(node.items.slice(i, i + 2))");
    expect(nodes).toContain('statRow: { flexDirection: "row" },');
    const list = fn(nodes, "ListNode");
    expect(list).toContain("const status = row.status?.text ? row.status : null;");
    expect(list).toContain("const below = Boolean(status) || metaBelow;");
    expect(list).toContain("const value = status?.text ?? (below ? null : row.meta);");
    // A board's card: the meta under its words, the end keeping whose card it is, an agent's with its face.
    const board = fn(nodes, "KanbanNode");
    expect(board).toContain("const value = metaBelow ? person : (card.meta ?? person);");
    expect(board).toContain('who={{ type: card.person.agent ? "agent" : "person", id: card.person.id }}');
  });

  test("a video whose address is neither a site's nor a file's names both kinds that play", async () => {
    const t = await words("pt-BR");
    const video = (source: string) =>
      ({ type: "Video", key: "v", source, file: null, address: source }) as unknown as RVideo;
    const say = (source: string) => {
      const note = videoNote(video(source), false);
      return t(`extensions.screen.video.${note.text}`);
    };
    expect(say("https://www.dailymotion.com/video/x7tgad0")).toBe(
      "Aqui só toca o endereço de um vídeo do YouTube, do Vimeo ou do Loom, ou um link direto para um arquivo de vídeo (como .mp4).",
    );
    expect(say("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      "Aqui só toca um arquivo de vídeo (.mp4, .webm, .mov, .m4v, .ogg ou .ogv) num endereço https público.",
    );
    // The phone's notice takes its words from the same choice as the web's.
    expect(fn(await atoNodes(), "MediaNode")).toContain("videoNote(node, failed)");
  });
});
