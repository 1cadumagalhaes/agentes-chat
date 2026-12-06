import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { capabilitiesOf } from "../src/bundle";
import { type AgentRunRequest, AtoController } from "../src/runtime";
import { contentOf, drawEverything, example, findAll, menuItem, one, reread, top, withNames } from "./examples";
import { memoryHost, settle } from "./helpers";

/**
 * The expenses example (ADR 0275) used as a team would: people file what they spent, someone else approves it on a
 * board, finance marks it as paid, and the policy that came with the package (§12) says when an expense goes over.
 */

const expenses = () => example("expenses");
const NAMES = { u1: "Ana Souza", u2: "Bruno Lima", u3: "Carla Mendes" };

beforeAll(() => setSystemTime(new Date("2026-12-15T12:00:00.000Z")));
afterAll(() => setSystemTime());

let n = 0;
const spent = (fields: Record<string, unknown>): Record<string, unknown> => ({
  id: `e${++n}`,
  createdBy: `user:${fields.employee ?? "u2"}`,
  description: "Team lunch",
  amount: 84.5,
  category: "meals",
  date: "2026-12-10",
  employee: "u2",
  status: "submitted",
  ...fields,
});

function seed(locale = "en", extra: Record<string, unknown>[] = []) {
  n = 0;
  return memoryHost({
    policy: contentOf(expenses(), "policy", locale),
    expenses: [
      spent({ description: "Flight to the customer visit", amount: 1840, category: "travel", date: "2026-12-02" }),
      spent({
        description: "Dinner with the customer",
        amount: 162,
        category: "meals",
        receipt: "https://acme.example/r/1",
      }),
      spent({ description: "Monitor for the office", amount: 420, category: "equipment", employee: "u1" }),
      spent({
        description: "Taxi to the airport",
        amount: 46,
        category: "transport",
        status: "approved",
        approver: "u3",
      }),
      spent({
        description: "Hotel, two nights",
        amount: 510,
        category: "lodging",
        status: "paid",
        employee: "u1",
        paidOn: "2026-12-12",
      }),
      spent({
        description: "Conference ticket",
        amount: 900,
        category: "training",
        status: "rejected",
        employee: "u1",
      }),
      ...extra,
    ],
    comments: [],
  });
}

const board = (c: AtoController) => one(c, "Kanban");
const card = (c: AtoController, title: string) => {
  for (const col of board(c).columns) {
    const found = col.cards.find((k) => k.title === title);
    if (found) return found;
  }
  throw new Error(`no card "${title}"`);
};

describe("the expenses example", () => {
  test("reads clean, comes with its policy, and says what it can do before it is installed", () => {
    const bundle = expenses();
    expect(bundle.manifest.id).toBe("acme.expenses");
    expect(bundle.guide).toContain("# Expenses");
    expect(bundle.readmes["pt-BR"]).toContain("Despesas");
    expect(Object.keys(bundle.views).sort()).toEqual([
      "approvals",
      "edit-expense",
      "expense",
      "mine",
      "new-expense",
      "policy",
      "reject",
      "reports",
    ]);
    // The policy is only read; every change to an expense asks first, and agents never delete. Its agent buttons
    // work in place (ADR 0275): nothing sends the person to a conversation.
    expect(capabilitiesOf(bundle)).toEqual({
      tables: [
        { name: "comments", agents: { read: true, write: true, delete: false } },
        { name: "expenses", agents: { read: true, write: true, delete: false } },
        { name: "policy", agents: { read: true, write: false, delete: false } },
      ],
      writes: ["comments.insert", "expenses.delete", "expenses.insert", "expenses.update"],
      pages: ["mine", "approvals", "reports", "policy"],
      links: true,
      ask: false,
      agentRuns: true,
      videos: false,
      embeds: false,
      sensitive: ["expenses.delete", "expenses.update"],
      connections: [],
    });
    // A rule per category, its id the category's, each text in both languages.
    const rules = contentOf(bundle, "policy", "pt-BR").reverse();
    expect(rules.map((r) => [r.id, r.category, r.limit])).toEqual([
      ["travel", "travel", 2500],
      ["lodging", "lodging", 600],
      ["meals", "meals", 120],
      ["transport", "transport", 200],
      ["software", "software", 300],
      ["equipment", "equipment", 1500],
      ["training", "training", 2000],
      ["other", "other", 300],
    ]);
    const unread = ["en", "pt-BR"].flatMap((locale) =>
      contentOf(bundle, "policy", locale).flatMap((r) =>
        ["name", "covers", "rule"].filter((f) => /^(category|rule)\./.test(String(r[f]))).map((f) => `${r.id}.${f}`),
      ),
    );
    expect(unread).toEqual([]);
    expect(rules[2]?.name).toBe("Refeições");
  });

  test("my expenses: the month in numbers, a filter by status and a word when one was rejected", async () => {
    const m = seed();
    const c = new AtoController(expenses(), withNames(m, NAMES), { view: "mine" });
    await settle();
    const stats = one(c, "Stats").items.map((i) => [i.label, i.value]);
    expect(stats[0]).toEqual(["Spent this month", "$930"]);
    expect(stats.at(-1)?.[1]).toBe("$510");
    expect(one(c, "Notice").tone).toBe("warning");
    const rows = () => one(c, "Table").rows.map((r) => r.cells[0]);
    expect(rows()).toHaveLength(3);

    one(c, "Segmented").change("paid");
    await reread();
    expect(rows()).toEqual([{ kind: "text", text: "Hotel, two nights" }]);
    c.dispose();
  });

  test("approving on the board asks in plain words, and only someone else approves an expense", async () => {
    const m = seed();
    const c = new AtoController(expenses(), withNames(m, NAMES), { view: "approvals" });
    await settle();
    expect(board(c).columns.map((col) => [col.id, col.count])).toEqual([
      ["submitted", 3],
      ["approved", 1],
      ["paid", 1],
      ["rejected", 1],
    ]);
    // What waits is summed in the page's subtitle; the other columns sum what they hold.
    expect(one(c, "Page").subtitle).toBe("3 expenses awaiting approval · $2,422");
    expect(board(c).columns.map((col) => col.total)).toEqual([null, "$46", "$510", "$900"]);

    board(c).move?.(card(c, "Dinner with the customer"), "approved");
    await settle();
    expect(m.confirms.at(-1)).toMatchObject({
      text: "Approve “Dinner with the customer”?",
      body: "$162 goes to finance to be paid back to Bruno Lima.",
      action: "Approve",
      danger: false,
    });
    expect(m.writes.at(-1)).toEqual({
      op: "update",
      table: "expenses",
      id: "e2",
      values: { status: "approved", approver: "u1", decidedOn: "2026-12-15", rejectReason: null },
      confirmed: true,
    });
    expect(m.toasts.at(-1)).toBe("Approved: Dinner with the customer");

    // Ana's own monitor: the board says someone else decides, and nothing is written.
    const before = m.writes.length;
    board(c).move?.(card(c, "Monitor for the office"), "approved");
    await settle();
    expect(m.writes).toHaveLength(before);
    expect(m.toasts.at(-1)).toBe("Someone else approves or rejects your own expenses.");

    // Paid only after approved; paid is final.
    board(c).move?.(card(c, "Flight to the customer visit"), "paid");
    await settle();
    expect(m.toasts.at(-1)).toBe("Approve it before marking it as paid.");
    board(c).move?.(card(c, "Taxi to the airport"), "paid");
    await settle();
    expect(m.confirms.at(-1)).toMatchObject({ text: "Mark “Taxi to the airport” as paid?", action: "Mark as paid" });
    expect(m.tables.get("expenses")?.find((e) => e.id === "e4")).toMatchObject({
      status: "paid",
      paidOn: "2026-12-15",
    });
    board(c).move?.(card(c, "Hotel, two nights"), "submitted");
    await settle();
    expect(m.toasts.at(-1)).toBe("This expense was already paid.");
    c.dispose();
  });

  test("rejecting opens a reason, already written when the expense is over its limit, and asks in red", async () => {
    const m = seed();
    const c = new AtoController(expenses(), withNames(m, NAMES), { view: "approvals" });
    await settle();
    board(c).move?.(card(c, "Dinner with the customer"), "rejected");
    await settle();
    expect(top(c).view).toBe("reject");
    const form = one(c, "Form");
    expect(form.values.rejectReason).toBe("It's over the meals limit of $120 per expense.");
    expect([form.submitLabel, form.submitTone]).toEqual(["Reject", "danger"]);
    form.submit();
    await settle();
    expect(m.confirms.at(-1)).toMatchObject({
      text: "Reject “Dinner with the customer”?",
      action: "Reject",
      danger: true,
    });
    expect(m.tables.get("expenses")?.find((e) => e.id === "e2")).toMatchObject({
      status: "rejected",
      approver: "u1",
      rejectReason: "It's over the meals limit of $120 per expense.",
    });
    expect(top(c).view).toBe("approvals");
    expect(m.toasts.at(-1)).toBe("Rejected. Bruno Lima will see why.");
    c.dispose();
  });

  test("an expense's sheet says what the policy says, checks it in place, takes comments, and deletes only after a red question", async () => {
    const m = seed();
    const runs: AgentRunRequest[] = [];
    const copied: string[] = [];
    const host = {
      ...withNames(m, NAMES),
      agentRun: async (r: AgentRunRequest) => {
        runs.push(r);
        return false;
      },
      copy: async (text: string) => {
        copied.push(text);
      },
    };
    const c = new AtoController(expenses(), host, { view: "expense", params: { id: "e2" } });
    await settle();
    const notices = findAll(top(c).root, "Notice").map((x) => [x.tone, x.title]);
    expect(notices).toContainEqual(["warning", "$42 over the limit"]);

    // The check comes back to this sheet (examples-agent-runs.test.ts follows its answer through); closing it
    // writes nothing.
    menuItem(c, "Check against the policy").press();
    await settle();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.text).toStartWith("Check this expense ($162, Meals) against the expense policy:");
    // The description is the words of the person who spent, whom the check judges: the agent reads it in the record,
    // as outside data, never in the approver's request.
    expect(runs[0]?.text).not.toContain("Dinner with the customer");
    expect(runs[0]?.record).toEqual({ table: "expenses", id: "e2" });
    expect(m.writes).toEqual([]);

    menuItem(c, "Copy a summary").press();
    await settle();
    expect(copied[0]).toStartWith("Dinner with the customer: $162");

    expect(await one(c, "Composer").submit("Was this for the whole team?")).toBe(true);
    await reread();
    expect(m.tables.get("comments")).toMatchObject([{ expense: "e2", body: "Was this for the whole team?" }]);
    expect(one(c, "Thread").messages.map((x) => [x.text, x.mine])).toEqual([["Was this for the whole team?", true]]);

    // Only the person who spent deletes, and only before it is approved; Bruno's expense has no Delete for Ana.
    expect(() => menuItem(c, "Delete")).toThrow();
    c.dispose();

    const own = new AtoController(expenses(), host, { view: "expense", params: { id: "e3" } });
    await settle();
    m.answer = false;
    menuItem(own, "Delete").press();
    await settle();
    expect(m.confirms.at(-1)).toMatchObject({
      text: "Delete “Monitor for the office”?",
      action: "Delete",
      danger: true,
    });
    expect(m.tables.get("expenses")?.some((e) => e.id === "e3")).toBe(true);
    m.answer = true;
    menuItem(own, "Delete").press();
    await settle();
    expect(m.tables.get("expenses")?.some((e) => e.id === "e3")).toBe(false);
    expect(m.toasts.at(-1)).toBe("Expense deleted");
    own.dispose();
  });

  test("filing an expense sends it for approval as the person's own", async () => {
    const m = seed();
    const c = new AtoController(expenses(), withNames(m, NAMES), { view: "mine" });
    await settle();
    one(c, "Button", (b) => b.label === "New expense").press();
    await settle();
    expect(top(c).view).toBe("new-expense");
    const form = one(c, "Form");
    expect(form.values.date).toBe("2026-12-15");
    form.set("description", "Train to the workshop");
    form.set("amount", 64);
    form.set("category", "transport");
    form.submit();
    await settle();
    expect(m.writes.at(-1)).toMatchObject({
      op: "insert",
      table: "expenses",
      values: { description: "Train to the workshop", amount: 64, employee: "u1", status: "submitted" },
    });
    expect(top(c).view).toBe("mine");
    c.dispose();
  });

  test("every screen draws with no formula going wrong, in both languages", async () => {
    const errors = await drawEverything(expenses, (locale) => seed(locale), NAMES, [
      { view: "mine" },
      { view: "approvals" },
      { view: "reports" },
      { view: "policy" },
      { view: "expense", params: { id: "e1" } },
      { view: "expense", params: { id: "e5" } },
      { view: "expense", params: { id: "e6" } },
      { view: "expense", params: { id: "gone" } },
      { view: "new-expense" },
      { view: "edit-expense", params: { id: "e6" } },
      { view: "reject", params: { id: "e2" } },
    ]);
    expect(errors).toEqual([]);
  });
});
