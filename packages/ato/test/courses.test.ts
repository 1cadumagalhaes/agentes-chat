import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Bundle, capabilitiesOf, readPackage } from "../src/bundle";
import type { ViewParams } from "../src/expr";
import { issueLine } from "../src/issues";
import type { RFrame, RList, RNode, RPage } from "../src/nodes";
import { AtoController } from "../src/runtime";
import type { AtoRecord } from "../src/schema";
import type { MediaReport } from "../src/video";
import { EXAMPLES, memoryHost, readFolder, settle } from "./helpers";

/**
 * The courses example (ADR 0275 §11) used as a team would: a lesson's video saves where the person stopped, the next
 * visit starts there, and the course's main button picks the lesson to watch.
 */

function courses(): Bundle {
  const read = readPackage(readFolder(join(EXAMPLES, "courses")));
  if (!read.ok) throw new Error(read.issues.map(issueLine).join("\n"));
  return read.bundle;
}

const at = (day: number) => `2026-12-0${day}T10:00:00.000Z`;

const record = (id: string, fields: Record<string, unknown>, updatedAt = at(1)): AtoRecord => ({
  id,
  createdAt: at(1),
  updatedAt,
  createdBy: "user:u1",
  updatedBy: "user:u1",
  ...fields,
});

const lessonOf = (id: string, sequence: number, title: string, video: string) =>
  record(id, { course: "c1", title, video, sequence });

/** Ana's progress in a lesson of the course `c1`. */
const mine = (id: string, lesson: string, fields: Record<string, unknown>, updatedAt = at(1)): AtoRecord =>
  record(id, { lesson, course: "c1", person: "u1", position: 0, duration: 600, percent: 0, ...fields }, updatedAt);

/** The course `c1` with three lessons: two on YouTube (the second's address starts it at 0:15), one on Vimeo. */
function seed(progress: AtoRecord[] = []) {
  return {
    courses: [record("c1", { title: "Onboarding" })],
    lessons: [
      lessonOf("l1", 1, "Welcome to Acme", "https://www.youtube.com/watch?v=acmeLesson1"),
      lessonOf("l2", 2, "Your first week", "https://youtu.be/acmeLesson2?t=15"),
      lessonOf("l3", 3, "Asking for help", "https://vimeo.com/123456789"),
    ],
    progress,
  };
}

const lessonPage = (id: string) => ({ view: "lesson", params: { id, course: "c1" } });

const top = (c: AtoController): RFrame => c.getSnapshot().at(-1) as RFrame;

/** Every node of a type in a drawn tree, in the order they are drawn. */
function findAll<T extends RNode["type"]>(node: RNode | null, type: T, out: Extract<RNode, { type: T }>[] = []) {
  if (!node) return out;
  if (node.type === type) out.push(node as Extract<RNode, { type: T }>);
  for (const v of Object.values(node)) {
    for (const k of Array.isArray(v) ? v : [v]) {
      if (k && typeof k === "object" && "type" in k && "key" in k) findAll(k as RNode, type, out);
    }
  }
  return out;
}

/** The lesson's player, as the app drew it last. */
function embed(c: AtoController) {
  const node = findAll(top(c).root, "Embed")[0];
  if (!node) throw new Error("expected the lesson's video");
  return node;
}

/** What the player says, through the node drawn last, as a renderer does. */
const report = (c: AtoController, r: MediaReport) => embed(c).report(r);

/** A second at a time, from `from` to `to`, as a player's time updates come. */
function watch(c: AtoController, from: number, to: number) {
  for (let s = from + 1; s <= to; s++) report(c, { type: "time", position: s, duration: 600 });
}

const rows = (list: RList | undefined) => list?.rows.map((r) => [r.title, r.subtitle, r.meta]);

describe("the courses example", () => {
  test("reads clean, and says what it can do before it is installed", () => {
    const bundle = courses();
    expect(bundle.manifest.id).toBe("acme.courses");
    expect(bundle.guide).toContain("# Courses");
    expect(bundle.readme).toContain("A video's site is reached only when someone presses play");
    expect(bundle.readmes["pt-BR"]).toContain("só é acessado quando alguém aperta o play");
    expect(Object.keys(bundle.views).sort()).toEqual([
      "course",
      "courses",
      "edit-course",
      "edit-lesson",
      "lesson",
      "new-course",
      "new-lesson",
      "team",
    ]);
    expect(capabilitiesOf(bundle)).toEqual({
      tables: [
        { name: "courses", agents: { read: true, write: true, delete: false } },
        { name: "lessons", agents: { read: true, write: true, delete: false } },
        { name: "progress", agents: { read: true, write: false, delete: false } },
      ],
      writes: [
        "courses.delete",
        "courses.insert",
        "courses.update",
        "lessons.delete",
        "lessons.insert",
        "lessons.update",
        "progress.insert",
        "progress.update",
      ],
      pages: ["courses", "team"],
      links: false,
      ask: false,
      videos: true,
      embeds: true,
      sensitive: ["courses.delete", "lessons.delete"],
    });
    expect(bundle.ops["progress.update"]).toEqual(["done", "duration", "percent", "position"]);
    const keys = (tag: string) => Object.keys(bundle.locales[tag] ?? {}).sort();
    expect(keys("pt-BR")).toEqual(keys("en"));
  });

  test("a lesson saves where the person is while they watch, and starts there the next time", async () => {
    const bundle = courses();
    const m = memoryHost(seed());
    const c = new AtoController(bundle, m.host, lessonPage("l1"));
    await settle();
    expect(embed(c).start).toBe(0);

    // Ten seconds of playing save the place: one record for the person and the lesson.
    report(c, { type: "play", position: 0, duration: 600 });
    watch(c, 0, 10);
    await settle();
    expect(m.writes).toEqual([
      {
        op: "insert",
        table: "progress",
        values: { lesson: "l1", course: "c1", person: "u1", position: 10, duration: 600, percent: 1, done: false },
      },
    ]);

    // A pause saves again, into the same record: the save read the view's queries again first.
    watch(c, 10, 12);
    report(c, { type: "pause", position: 12, duration: 600 });
    await settle();
    expect(m.writes.filter((w) => w.op === "insert")).toHaveLength(1);
    expect(m.writes.at(-1)).toEqual({
      op: "update",
      table: "progress",
      id: m.tables.get("progress")?.[0]?.id,
      values: { position: 12, duration: 600, percent: 2, done: false },
    });
    c.dispose();
    await settle();
    expect(m.writes).toHaveLength(2);

    // Back on the lesson, it starts where the person stopped; its end completes it and says so.
    const again = new AtoController(bundle, m.host, lessonPage("l1"));
    await settle();
    expect(embed(again).start).toBe(12);
    report(again, { type: "play", position: 12, duration: 600 });
    report(again, { type: "end", duration: 600 });
    await settle();
    expect(m.tables.get("progress")).toHaveLength(1);
    expect(m.tables.get("progress")?.[0]).toMatchObject({ position: 600, percent: 100, done: true });
    expect(m.toasts).toEqual(["Lesson completed"]);
    // Nobody pressed anything: no save stopped to ask.
    expect(m.confirms).toEqual([]);
    again.dispose();
  });

  test("leaving a lesson saves where the person stopped", async () => {
    const m = memoryHost(seed());
    const c = new AtoController(courses(), m.host, lessonPage("l1"));
    await settle();
    report(c, { type: "play", position: 0, duration: 600 });
    watch(c, 0, 5);
    c.dispose();
    await settle();
    expect(m.writes).toEqual([
      {
        op: "insert",
        table: "progress",
        values: { lesson: "l1", course: "c1", person: "u1", position: 5, duration: 600, percent: 0, done: false },
      },
    ]);
  });

  test("a lesson whose address is a video file plays in the app's player and saves the same way", async () => {
    const file = lessonOf("l4", 4, "Answering customers", "https://videos.acme.example/support.mp4#t=5");
    const m = memoryHost({ ...seed(), lessons: [...seed().lessons, file] });
    const c = new AtoController(courses(), m.host, lessonPage("l4"));
    await settle();
    const video = () => {
      const node = findAll(top(c).root, "Video")[0];
      if (!node) throw new Error("expected the lesson's file player");
      return node;
    };
    expect(findAll(top(c).root, "Embed")).toEqual([]);
    expect(video().file?.url).toBe("https://videos.acme.example/support.mp4");
    expect(video().start).toBe(5);

    video().report({ type: "play", position: 5, duration: 120 });
    for (let s = 6; s <= 15; s++) video().report({ type: "time", position: s, duration: 120 });
    await settle();
    expect(m.writes).toEqual([
      {
        op: "insert",
        table: "progress",
        values: { lesson: "l4", course: "c1", person: "u1", position: 15, duration: 120, percent: 12, done: false },
      },
    ]);
    c.dispose();

    // A site's lesson draws no file player.
    const site = new AtoController(courses(), memoryHost(seed()).host, lessonPage("l1"));
    await settle();
    expect(findAll(top(site).root, "Video")).toEqual([]);
    site.dispose();
  });

  test("a lesson with nothing to resume starts where its address says: never watched, or completed", async () => {
    const completed = mine("p1", "l2", { position: 600, percent: 100, done: true });
    for (const progress of [[], [completed]]) {
      const c = new AtoController(courses(), memoryHost(seed(progress)).host, lessonPage("l2"));
      await settle();
      expect(embed(c).start).toBe(15);
      c.dispose();
    }
  });

  test("Mark as completed completes a lesson nobody played", async () => {
    const m = memoryHost(seed());
    const c = new AtoController(courses(), m.host, lessonPage("l3"));
    await settle();
    const markDone = (top(c).root as RPage).actions[0];
    if (markDone?.type !== "Button") throw new Error("expected the Mark as completed button");
    markDone.press();
    await settle();
    expect(m.writes).toEqual([
      {
        op: "insert",
        table: "progress",
        values: { lesson: "l3", course: "c1", person: "u1", done: true, percent: 100 },
      },
    ]);
    expect(m.toasts).toEqual(["Lesson marked as completed"]);
    c.dispose();
  });

  test("a course shows where the person is in each lesson, and its main button picks the lesson to watch", async () => {
    const open = async (progress: AtoRecord[]) => {
      const m = memoryHost(seed(progress));
      const opened: { view: string; params: Record<string, unknown> }[] = [];
      const c = new AtoController(
        courses(),
        { ...m.host, navigate: (view, params) => opened.push({ view, params }) },
        { view: "course", params: { id: "c1" } },
      );
      await settle();
      const page = top(c).root as RPage;
      const lessons = findAll(page, "List")[0];
      const main = page.actions[0];
      if (main?.type !== "Button") throw new Error("expected the course's main button");
      main.press();
      await settle();
      c.dispose();
      return { label: main.label, opened, statuses: lessons?.rows.map((r) => r.status?.text) };
    };
    const first = mine("p1", "l1", { position: 600, percent: 100, done: true });

    // Nothing watched yet: the first lesson.
    expect(await open([])).toEqual({
      label: "Start",
      opened: [{ view: "lesson", params: { id: "l1", course: "c1" } }],
      statuses: ["Not started", "Not started", "Not started"],
    });
    // Nothing in progress: the lesson after as many as were completed.
    expect(await open([first])).toMatchObject({ label: "Continue", opened: [{ params: { id: "l2" } }] });
    // Lessons in progress: the one watched last.
    const second = mine("p2", "l2", { position: 30, percent: 5 }, at(2));
    const third = mine("p3", "l3", { position: 60, percent: 10 }, at(3));
    expect(await open([first, second, third])).toMatchObject({
      label: "Continue",
      opened: [{ params: { id: "l3" } }],
      statuses: ["Completed", "5%", "10%"],
    });
    // All completed: from the start again.
    const all = ["l1", "l2", "l3"].map((l, i) => mine(`p${i}`, l, { position: 600, percent: 100, done: true }));
    expect(await open(all)).toMatchObject({ label: "Watch again", opened: [{ params: { id: "l1" } }] });
  });

  test("the courses page resumes the lesson in progress and counts what was completed", async () => {
    const progress = [
      mine("p1", "l1", { position: 600, percent: 100, done: true }),
      mine("p2", "l2", { position: 30, percent: 5 }, at(2)),
    ];
    const c = new AtoController(courses(), memoryHost(seed(progress)).host, { view: "courses" });
    await settle();
    const [resume, all] = findAll(top(c).root, "List");
    expect(rows(resume)).toEqual([["Your first week", "Onboarding", "5% watched"]]);
    expect(rows(all)).toEqual([["Onboarding", "1 of 3 lessons completed", null]]);
    c.dispose();
  });

  test("a course shows its intro only when it has one: a site's video in its player, a file in the app's", async () => {
    const draw = async (fields: Record<string, unknown>) => {
      const m = memoryHost({ ...seed(), courses: [record("c1", fields)] });
      const c = new AtoController(courses(), m.host, { view: "course", params: { id: "c1" } });
      await settle();
      const root = top(c).root;
      const drawn = { video: findAll(root, "Video")[0] ?? null, embed: findAll(root, "Embed")[0] ?? null };
      c.dispose();
      return drawn;
    };
    expect(await draw({ title: "Onboarding" })).toEqual({ video: null, embed: null });
    const file = await draw({ title: "Onboarding", intro: "https://videos.acme.example/onboarding/intro.mp4" });
    expect(file.embed).toBeNull();
    expect(file.video?.file?.host).toBe("videos.acme.example");
    expect(file.video?.title).toBe("Course intro");
    for (const intro of [
      "https://www.youtube.com/watch?v=acmeIntro01",
      "https://youtu.be/acmeIntro01",
      "https://vimeo.com/123456789",
      "https://www.loom.com/share/0123456789abcdef0123456789abcdef",
    ]) {
      const site = await draw({ title: "Onboarding", intro });
      expect({ intro, video: site.video }).toEqual({ intro, video: null });
      expect({ intro, playable: Boolean(site.embed?.video), title: site.embed?.title }).toEqual({
        intro,
        playable: true,
        title: "Course intro",
      });
    }
  });

  test("a course's count of lessons, and none said while it has none (its list says so)", async () => {
    const subtitle = async (lessons: AtoRecord[]) => {
      const m = memoryHost({ ...seed(), lessons });
      const c = new AtoController(courses(), m.host, { view: "course", params: { id: "c1" } });
      await settle();
      const page = top(c).root as RPage;
      c.dispose();
      return page.subtitle;
    };
    expect(await subtitle(seed().lessons)).toBe("3 lessons");
    expect(await subtitle(seed().lessons.slice(0, 1))).toBe("1 lesson");
    expect(await subtitle([])).toBeNull();
  });

  test("every screen draws with no formula going wrong", async () => {
    const progress = [
      mine("p1", "l1", { position: 600, percent: 100, done: true }),
      mine("p2", "l2", { position: 30, percent: 5 }, at(2)),
    ];
    const m = memoryHost(seed(progress));
    const errors: string[] = [];
    const entries: { view: string; params?: ViewParams }[] = [
      { view: "courses" },
      { view: "course", params: { id: "c1" } },
      lessonPage("l2"),
      { view: "team" },
      { view: "new-course" },
      { view: "edit-course", params: { id: "c1" } },
      { view: "new-lesson", params: { course: "c1", next: 4 } },
      { view: "edit-lesson", params: { id: "l1" } },
    ];
    for (const entry of entries) {
      const c = new AtoController(
        courses(),
        { ...m.host, onFormulaError: (error, source) => errors.push(`${entry.view}: ${source}: ${String(error)}`) },
        entry,
      );
      await settle();
      expect(top(c).loading).toBe(false);
      expect(top(c).root).not.toBeNull();
      c.dispose();
    }
    expect(errors).toEqual([]);
  });
});
