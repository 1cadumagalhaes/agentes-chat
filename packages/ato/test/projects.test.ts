import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { capabilitiesOf } from "../src/bundle";
import type { RValue } from "../src/nodes";
import { AtoController } from "../src/runtime";
import { drawEverything, example, findAll, menuItem, one, reread, top, withNames } from "./examples";
import { memoryHost, settle } from "./helpers";

/**
 * The projects example (ADR 0275) used as a team would: a board per project, a list with filters, updates from people
 * and agents, and a task handed to an agent that then moves it.
 */

const projects = () => example("projects");
const NAMES = { u1: "Ana Souza", u2: "Bruno Lima", scout: "Scout" };

beforeAll(() => setSystemTime(new Date("2026-12-15T12:00:00.000Z")));
afterAll(() => setSystemTime());

const task = (id: string, fields: Record<string, unknown>) => ({
  id,
  project: "p1",
  title: id,
  status: "todo",
  priority: "medium",
  archived: false,
  ...fields,
});

function seed() {
  return memoryHost({
    projects: [
      { id: "p1", name: "Website relaunch", lead: "u1", status: "active", due: "2027-01-30" },
      { id: "p2", name: "Customer onboarding", lead: "u2", status: "planning" },
    ],
    tasks: [
      task("t1", {
        title: "Write the welcome email",
        assignee: "u1",
        estimate: 4,
        priority: "high",
        due: "2026-12-18",
      }),
      task("t2", { title: "Draft the pricing page", status: "doing", assignee: "u2", agent: "scout", estimate: 6 }),
      task("t3", { title: "Check the new menu on phones", status: "review", assignee: "u2" }),
      task("t4", { title: "Pick the photos", status: "done", assignee: "u1", doneOn: "2026-12-10" }),
      task("t5", { title: "Move the old blog posts", estimate: 3 }),
      task("t6", { title: "Old banner", assignee: "u1", archived: true }),
      task("t7", { project: "p2", title: "Welcome call script", assignee: "u2" }),
    ],
    updates: [
      { project: "p1", body: "The new navigation is live on staging.", kind: "milestone", createdBy: "user:u2" },
      {
        project: "p1",
        task: "t2",
        body: "First draft of the pricing page is ready.",
        kind: "update",
        createdBy: "agent:scout",
      },
    ],
  });
}

const projectPage = { view: "project", params: { id: "p1" } };
const board = (c: AtoController) => one(c, "Kanban");
const titles = (c: AtoController) => board(c).columns.map((col) => [col.id, col.cards.map((k) => k.title)]);
const text = (v: RValue | undefined) => (v && v.kind === "text" ? v.text : v);

describe("the projects example", () => {
  test("reads clean and says what it can do before it is installed", () => {
    const bundle = projects();
    expect(bundle.manifest.id).toBe("acme.projects");
    expect(bundle.guide).toContain("# Projects");
    expect(bundle.readmes["pt-BR"]).toContain("Projetos");
    expect(Object.keys(bundle.views).sort()).toEqual([
      "assign",
      "edit-project",
      "new-project",
      "new-task",
      "project",
      "projects",
      "task",
    ]);
    // Agents read and write every table; only people delete, and deleting asks first. Handing a task over opens a
    // conversation; asking how it's going works in place (ADR 0275).
    expect(capabilitiesOf(bundle)).toEqual({
      tables: [
        { name: "projects", agents: { read: true, write: true, delete: false } },
        { name: "tasks", agents: { read: true, write: true, delete: false } },
        { name: "updates", agents: { read: true, write: true, delete: false } },
      ],
      writes: [
        "projects.delete",
        "projects.insert",
        "projects.update",
        "tasks.delete",
        "tasks.insert",
        "tasks.update",
        "updates.insert",
      ],
      pages: ["projects"],
      links: false,
      ask: true,
      agentRuns: true,
      videos: false,
      embeds: false,
      sensitive: ["projects.delete", "tasks.delete"],
      connections: [],
    });
    const keys = (tag: string) => Object.keys(bundle.locales[tag] ?? {}).sort();
    expect(keys("pt-BR")).toEqual(keys("en"));
  });

  test("the projects page lists each project's progress, the person's tasks and the agents at work", async () => {
    const c = new AtoController(projects(), withNames(seed(), NAMES), { view: "projects" });
    await settle();
    const lists = findAll(top(c).root, "List");
    expect(lists).toHaveLength(3);
    expect(lists[0]?.rows.map((r) => [r.title, r.subtitle, r.status?.text])).toEqual([
      ["Customer onboarding", "0 of 1 task done", "Planning"],
      ["Website relaunch", "1 of 5 tasks done · Due Jan 30, 2027", "In progress"],
    ]);
    expect(lists[1]?.rows.map((r) => r.title)).toEqual(["Write the welcome email"]);
    expect(lists[2]?.rows.map((r) => [r.title, r.subtitle, r.leading?.kind])).toEqual([
      ["Draft the pricing page", "Scout · Website relaunch", "agent"],
    ]);
    c.dispose();
  });

  test("the board shows each column's total, filters to the person's tasks and moves a card to done", async () => {
    const m = seed();
    const c = new AtoController(projects(), withNames(m, NAMES), projectPage);
    await settle();
    expect(titles(c)).toEqual([
      ["todo", ["Write the welcome email", "Move the old blog posts"]],
      ["doing", ["Draft the pricing page"]],
      ["review", ["Check the new menu on phones"]],
      ["done", ["Pick the photos"]],
    ]);
    expect(board(c).columns.map((col) => col.total)).toEqual(["7 h", "6 h", null, null]);
    // A card handed to an agent names the agent.
    expect(board(c).columns[1]?.cards[0]?.person).toEqual({ id: "scout", agent: true, name: "Scout" });

    one(c, "Toggle").change(true);
    await settle();
    expect(titles(c)).toEqual([
      ["todo", ["Write the welcome email"]],
      ["doing", []],
      ["review", []],
      ["done", ["Pick the photos"]],
    ]);

    const card = board(c).columns[0]?.cards[0];
    if (!card) throw new Error("no card");
    board(c).move?.(card, "done");
    await settle();
    expect(m.writes.at(-1)).toEqual({
      op: "update",
      table: "tasks",
      id: "t1",
      values: { status: "done", doneOn: "2026-12-15" },
    });
    expect(m.toasts).toEqual(["Done: Write the welcome email"]);
    expect(m.confirms).toEqual([]);
    c.dispose();
  });

  test("the list filters by who has a task, by the person and by archived, on the server's conditions", async () => {
    const m = seed();
    const c = new AtoController(projects(), withNames(m, NAMES), projectPage);
    await settle();
    one(c, "Tabs").select("list");
    await settle();
    const rows = () => one(c, "Table").rows.map((r) => text(r.cells[0]));
    expect(rows()).toHaveLength(5);

    one(c, "Select", (s) => s.label === "Who").change("agents");
    await reread();
    expect(rows()).toEqual(["Draft the pricing page"]);
    expect(m.queries.at(-1)?.where).toContainEqual({ field: "agent", op: "empty", value: false });

    one(c, "Select", (s) => s.label === "Who").change("nobody");
    await reread();
    expect(rows()).toEqual(["Move the old blog posts"]);

    // "Only mine" and "Who" don't fight: turning one on clears the other.
    one(c, "Toggle", (t) => t.label === "Only mine").change(true);
    await reread();
    expect(one(c, "Select", (s) => s.label === "Who").value).toBeNull();
    expect(rows()).toEqual(["Write the welcome email", "Pick the photos"]);

    one(c, "Toggle", (t) => t.label === "Show archived").change(true);
    await reread();
    expect(rows()).toContain("Old banner");
    c.dispose();
  });

  test("a person hands a task to an agent: the task names it, the project says so, and the agent is asked", async () => {
    const m = seed();
    const asked: { agent: string | null; text: string }[] = [];
    const host = {
      ...withNames(m, NAMES),
      ask: async (r: { agent: string | null; text: string }) => {
        asked.push(r);
        return true;
      },
    };
    const c = new AtoController(projects(), host, { view: "task", params: { id: "t5", project: "p1" } });
    await settle();
    menuItem(c, "Hand to an agent…").press();
    await settle();
    expect(top(c).view).toBe("assign");
    const form = one(c, "Form");
    form.set("agent", "scout");
    form.set("brief", "Start with the posts from this year.");
    form.submit();
    await settle();
    expect(m.tables.get("tasks")?.find((t) => t.id === "t5")).toMatchObject({ agent: "scout" });
    expect(m.tables.get("updates")?.at(-1)).toMatchObject({
      project: "p1",
      task: "t5",
      body: "Handed to Scout: Start with the posts from this year.",
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.agent).toBe("scout");
    expect(asked[0]?.text).toContain(
      "I handed you the task “Move the old blog posts” in the project “Website relaunch”",
    );
    expect(top(c).view).toBe("task");

    await reread();
    expect(one(c, "Notice").text).toBe("Scout is on it. It moves the task as it works and posts what it did below.");
    c.dispose();
  });

  test("archiving a task asks in neutral words and takes it off the board", async () => {
    const m = seed();
    const c = new AtoController(projects(), withNames(m, NAMES), projectPage);
    await settle();
    const card = board(c).columns[0]?.cards[1];
    card?.press?.();
    await settle();
    expect(top(c).view).toBe("task");
    menuItem(c, "Archive").press();
    await settle();
    expect(m.confirms.at(-1)).toMatchObject({
      text: "Archive “Move the old blog posts”?",
      action: "Archive",
      danger: false,
    });
    expect(top(c).view).toBe("project");
    expect(m.toasts.at(-1)).toBe("Task archived");
    await reread();
    expect(titles(c)[0]).toEqual(["todo", ["Write the welcome email"]]);
    c.dispose();
  });

  test("every screen draws with no formula going wrong, in both languages", async () => {
    const errors = await drawEverything(projects, () => seed(), NAMES, [
      { view: "projects" },
      projectPage,
      { view: "project", params: { id: "p2" } },
      { view: "project", params: { id: "gone" } },
      { view: "task", params: { id: "t2", project: "p1" } },
      { view: "task", params: { id: "t4", project: "p1" } },
      { view: "task", params: { id: "t6", project: "p1" } },
      { view: "assign", params: { id: "t5", project: "p1" } },
      { view: "new-task", params: { project: "p1", status: "doing" } },
      { view: "new-project" },
      { view: "edit-project", params: { id: "p1" } },
    ]);
    expect(errors).toEqual([]);
  });
});
