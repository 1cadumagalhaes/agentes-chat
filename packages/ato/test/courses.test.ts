import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Bundle, capabilitiesOf, readPackage, translationsOf } from "../src/bundle";
import { packageAuthor, readContent } from "../src/content";
import type { ViewParams } from "../src/expr";
import { localeChain } from "../src/i18n";
import { issueLine } from "../src/issues";
import type { RFrame, RList, RNode, RPage } from "../src/nodes";
import { AtoController } from "../src/runtime";
import type { AtoRecord } from "../src/schema";
import type { MediaReport } from "../src/video";
import { EXAMPLES, memoryHost, readFolder, settle } from "./helpers";

/**
 * The courses example (ADR 0275 §11) used as a team would: its courses and lessons come with the package (§12), a
 * lesson's video saves where the person stopped, the next visit starts there, and the course's main button picks the
 * lesson to watch.
 */

function courses(): Bundle {
  const read = readPackage(readFolder(join(EXAMPLES, "courses")));
  if (!read.ok) throw new Error(read.issues.map(issueLine).join("\n"));
  return read.bundle;
}

const at = (day: number) => `2026-12-0${day}T10:00:00.000Z`;
const INSTALLED = "2026-12-01T09:00:00.000Z";

/**
 * A content table's records as the server serves them to a person reading `locale`: their keys as ids, the install's
 * times, the package as author. Seeded from the last to the first, so the host's newest first reads them in the
 * file's order, as the server does.
 */
function content(table: string, locale = "en", bundle = courses()): AtoRecord[] {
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

/** Ana's progress in a lesson of the course `storytelling`. */
const mine = (id: string, lesson: string, fields: Record<string, unknown>, updatedAt = at(1)): AtoRecord => ({
  id,
  createdAt: at(1),
  updatedAt,
  createdBy: "user:u1",
  updatedBy: "user:u1",
  lesson,
  course: "storytelling",
  person: "u1",
  position: 0,
  duration: 600,
  percent: 0,
  ...fields,
});

/**
 * The package's courses and lessons, and Ana's progress. Its first course, `storytelling`, has three lessons: Big Buck
 * Bunny on Vimeo, then Spring and Coffee Run on YouTube.
 */
function seed(progress: AtoRecord[] = [], lessons = content("lessons")) {
  return { courses: content("courses"), lessons, progress };
}

const lessonPage = (id: string, course = "storytelling") => ({ view: "lesson", params: { id, course } });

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

/** The lesson's player, as the app drew it last: a site's (`Embed`) or the app's own, for a file (`Video`). */
function player(c: AtoController) {
  const root = top(c).root;
  const drawn = [...findAll(root, "Embed"), ...findAll(root, "Video")];
  if (drawn.length !== 1) throw new Error(`expected the lesson's one video, got ${drawn.length}`);
  return drawn[0] as NonNullable<(typeof drawn)[number]>;
}

/** What the player says, through the node drawn last, as a renderer does. */
const report = (c: AtoController, r: MediaReport) => player(c).report(r);

/** A second at a time, from `from` to `to`, as a player's time updates come. */
function watch(c: AtoController, from: number, to: number) {
  for (let s = from + 1; s <= to; s++) report(c, { type: "time", position: s, duration: 600 });
}

const rows = (list: RList | undefined) => list?.rows.map((r) => [r.title, r.subtitle, r.meta]);

describe("the courses example", () => {
  test("reads clean, comes with its courses and lessons, and says what it can do before it is installed", () => {
    const bundle = courses();
    expect(bundle.manifest.id).toBe("acme.courses");
    expect(bundle.guide).toContain("# Courses");
    expect(bundle.readme).toContain("A video's site is reached only when someone presses play");
    expect(bundle.readmes["pt-BR"]).toContain("só é acessado quando alguém aperta o play");
    expect(Object.keys(bundle.views).sort()).toEqual(["course", "courses", "lesson", "team"]);
    // Courses and lessons only read: its screens write progress alone, and agents read all three.
    expect(capabilitiesOf(bundle)).toEqual({
      tables: [
        { name: "courses", agents: { read: true, write: false, delete: false } },
        { name: "lessons", agents: { read: true, write: false, delete: false } },
        { name: "progress", agents: { read: true, write: false, delete: false } },
      ],
      writes: ["progress.insert", "progress.update"],
      pages: ["courses", "team"],
      links: false,
      ask: false,
      agentRuns: false,
      videos: true,
      embeds: true,
      sensitive: [],
      connections: [],
    });
    expect(bundle.ops["progress.update"]).toEqual(["done", "duration", "percent", "position"]);
    const keys = (tag: string) => Object.keys(bundle.locales[tag] ?? {}).sort();
    expect(keys("pt-BR")).toEqual(keys("en"));

    expect(bundle.content?.courses?.map((c) => c.id)).toEqual(["storytelling", "open-movies", "trailers"]);
    const lessons = content("lessons").reverse();
    expect(lessons.map((l) => [l.course, l.sequence, l.id])).toEqual([
      ["storytelling", 1, "big-buck-bunny"],
      ["storytelling", 2, "spring"],
      ["storytelling", 3, "coffee-run"],
      ["open-movies", 1, "elephants-dream"],
      ["open-movies", 2, "sintel"],
      ["open-movies", 3, "tears-of-steel"],
      ["trailers", 1, "big-buck-bunny-trailer"],
      ["trailers", 2, "sintel-trailer"],
      ["trailers", 3, "agent-327"],
    ]);
    // Every text in both languages, none left as its key.
    const unread = ["en", "pt-BR"].flatMap((locale) =>
      [...content("courses", locale), ...content("lessons", locale)].flatMap((r) =>
        ["title", "summary", "notes"]
          .filter((field) => typeof r[field] !== "string" || String(r[field]).startsWith("catalog."))
          .filter((field) => field !== "summary" || r.course === undefined)
          .filter((field) => field !== "notes" || r.course !== undefined)
          .map((field) => `${locale} ${r.id}.${field}`),
      ),
    );
    expect(unread).toEqual([]);
    expect(content("courses", "pt-BR").at(-1)?.title).toBe("Contar uma história sem palavras");
  });

  test("a person reads the courses, their lessons and the screens in their language", async () => {
    const m = memoryHost({ courses: content("courses", "pt-BR"), lessons: content("lessons", "pt-BR"), progress: [] });
    const c = new AtoController(courses(), { ...m.host, locales: ["pt-BR"] }, { view: "courses" });
    await settle();
    const [all] = findAll(top(c).root, "List");
    expect(rows(all)).toEqual([
      ["Contar uma história sem palavras", "0 de 3 aulas concluídas", null],
      ["Os primeiros filmes abertos", "0 de 3 aulas concluídas", null],
      ["Vender um filme em poucos minutos", "0 de 3 aulas concluídas", null],
    ]);
    c.dispose();
  });

  test("a lesson plays a site's video in that site's player, and a video file in the app's", async () => {
    const played: Record<string, string> = {};
    for (const lesson of content("lessons").reverse()) {
      const c = new AtoController(courses(), memoryHost(seed()).host, lessonPage(lesson.id, String(lesson.course)));
      await settle();
      const p = player(c);
      expect({ id: lesson.id, title: p.title }).toEqual({ id: lesson.id, title: String(lesson.title) });
      played[lesson.id] = p.type === "Embed" ? String(p.video?.provider) : `file from ${p.file?.host}`;
      c.dispose();
    }
    expect(played).toEqual({
      "big-buck-bunny": "vimeo",
      spring: "youtube",
      "coffee-run": "youtube",
      "elephants-dream": "vimeo",
      sintel: "youtube",
      "tears-of-steel": "youtube",
      "big-buck-bunny-trailer": "file from download.blender.org",
      "sintel-trailer": "file from download.blender.org",
      "agent-327": "youtube",
    });
  });

  test("a lesson saves where the person is while they watch, and starts there the next time", async () => {
    const bundle = courses();
    const m = memoryHost(seed());
    const c = new AtoController(bundle, m.host, lessonPage("spring"));
    await settle();
    expect(player(c).start).toBe(0);

    // Ten seconds of playing save the place: one record for the person and the lesson.
    report(c, { type: "play", position: 0, duration: 600 });
    watch(c, 0, 10);
    await settle();
    expect(m.writes).toEqual([
      {
        op: "insert",
        table: "progress",
        values: {
          lesson: "spring",
          course: "storytelling",
          person: "u1",
          position: 10,
          duration: 600,
          percent: 1,
          done: false,
        },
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
    const again = new AtoController(bundle, m.host, lessonPage("spring"));
    await settle();
    expect(player(again).start).toBe(12);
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

  test("a video file saves where the person stopped just as a site's video does", async () => {
    const m = memoryHost(seed());
    const c = new AtoController(courses(), m.host, lessonPage("sintel-trailer", "trailers"));
    await settle();
    expect(player(c).type).toBe("Video");
    report(c, { type: "play", position: 0, duration: 52 });
    for (let s = 1; s <= 10; s++) report(c, { type: "time", position: s, duration: 52 });
    await settle();
    expect(m.writes).toEqual([
      {
        op: "insert",
        table: "progress",
        values: {
          lesson: "sintel-trailer",
          course: "trailers",
          person: "u1",
          position: 10,
          duration: 52,
          percent: 19,
          done: false,
        },
      },
    ]);
    c.dispose();
  });

  test("leaving a lesson saves where the person stopped", async () => {
    const m = memoryHost(seed());
    const c = new AtoController(courses(), m.host, lessonPage("coffee-run"));
    await settle();
    report(c, { type: "play", position: 0, duration: 600 });
    watch(c, 0, 5);
    c.dispose();
    await settle();
    expect(m.writes).toEqual([
      {
        op: "insert",
        table: "progress",
        values: {
          lesson: "coffee-run",
          course: "storytelling",
          person: "u1",
          position: 5,
          duration: 600,
          percent: 0,
          done: false,
        },
      },
    ]);
  });

  test("a lesson whose address is a video file plays in the app's player and saves the same way", async () => {
    // A fourth lesson whose address is a file that starts at 0:05, shaped as the server serves content.
    const spring = content("lessons").find((l) => l.id === "spring");
    if (!spring) throw new Error("expected the lesson spring");
    const file: AtoRecord = {
      ...spring,
      id: "answering-customers",
      sequence: 4,
      title: "Answering customers",
      video: "https://videos.acme.example/support.mp4#t=5",
    };
    const m = memoryHost(seed([], [...content("lessons"), file]));
    const c = new AtoController(courses(), m.host, lessonPage("answering-customers"));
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
        values: {
          lesson: "answering-customers",
          course: "storytelling",
          person: "u1",
          position: 15,
          duration: 120,
          percent: 12,
          done: false,
        },
      },
    ]);
    c.dispose();

    // A site's lesson draws no file player.
    const site = new AtoController(courses(), memoryHost(seed()).host, lessonPage("spring"));
    await settle();
    expect(findAll(top(site).root, "Video")).toEqual([]);
    site.dispose();
  });

  test("a lesson with nothing to resume starts where its address says: never watched, or completed", async () => {
    // A lesson whose address starts it at 0:15.
    const lessons = content("lessons").map((l) =>
      l.id === "spring" ? { ...l, video: "https://youtu.be/WhWc3b3KhnY?t=15" } : l,
    );
    const completed = mine("p1", "spring", { position: 600, percent: 100, done: true });
    for (const progress of [[], [completed]]) {
      const c = new AtoController(courses(), memoryHost(seed(progress, lessons)).host, lessonPage("spring"));
      await settle();
      expect(player(c).start).toBe(15);
      c.dispose();
    }
  });

  test("Mark as completed completes a lesson nobody played", async () => {
    const m = memoryHost(seed());
    const c = new AtoController(courses(), m.host, lessonPage("big-buck-bunny"));
    await settle();
    const markDone = (top(c).root as RPage).actions[0];
    if (markDone?.type !== "Button") throw new Error("expected the Mark as completed button");
    markDone.press();
    await settle();
    expect(m.writes).toEqual([
      {
        op: "insert",
        table: "progress",
        values: { lesson: "big-buck-bunny", course: "storytelling", person: "u1", done: true, percent: 100 },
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
        { view: "course", params: { id: "storytelling" } },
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
    const first = mine("p1", "big-buck-bunny", { position: 600, percent: 100, done: true });

    // Nothing watched yet: the first lesson.
    expect(await open([])).toEqual({
      label: "Start",
      opened: [{ view: "lesson", params: { id: "big-buck-bunny", course: "storytelling" } }],
      statuses: ["Not started", "Not started", "Not started"],
    });
    // Nothing in progress: the lesson after as many as were completed.
    expect(await open([first])).toMatchObject({ label: "Continue", opened: [{ params: { id: "spring" } }] });
    // Lessons in progress: the one watched last.
    const second = mine("p2", "spring", { position: 30, percent: 5 }, at(2));
    const third = mine("p3", "coffee-run", { position: 60, percent: 10 }, at(3));
    expect(await open([first, second, third])).toMatchObject({
      label: "Continue",
      opened: [{ params: { id: "coffee-run" } }],
      statuses: ["Completed", "5%", "10%"],
    });
    // All completed: from the start again.
    const all = ["big-buck-bunny", "spring", "coffee-run"].map((l, i) =>
      mine(`p${i}`, l, { position: 600, percent: 100, done: true }),
    );
    expect(await open(all)).toMatchObject({ label: "Watch again", opened: [{ params: { id: "big-buck-bunny" } }] });
  });

  test("the courses page resumes the lesson in progress and counts what was completed", async () => {
    const progress = [
      mine("p1", "big-buck-bunny", { position: 600, percent: 100, done: true }),
      mine("p2", "spring", { position: 30, percent: 5 }, at(2)),
    ];
    const c = new AtoController(courses(), memoryHost(seed(progress)).host, { view: "courses" });
    await settle();
    const [resume, all] = findAll(top(c).root, "List");
    expect(rows(resume)).toEqual([["Spring: telling it with color", "Telling a story without words", "5% watched"]]);
    expect(rows(all)).toEqual([
      ["Telling a story without words", "1 of 3 lessons completed", null],
      ["The first open movies", "0 of 3 lessons completed", null],
      ["Selling a film in a few minutes", "0 of 3 lessons completed", null],
    ]);
    c.dispose();
  });

  test("a course's count of lessons, and none said while it has none (its list says so)", async () => {
    const subtitle = async (lessons: AtoRecord[]) => {
      const m = memoryHost(seed([], lessons));
      const c = new AtoController(courses(), m.host, { view: "course", params: { id: "storytelling" } });
      await settle();
      const page = top(c).root as RPage;
      c.dispose();
      return page.subtitle;
    };
    expect(await subtitle(content("lessons"))).toBe("3 lessons");
    expect(await subtitle(content("lessons").filter((l) => l.id === "big-buck-bunny"))).toBe("1 lesson");
    expect(await subtitle([])).toBeNull();
  });

  test("Team reads well before anyone watched: counts at zero and the activity's empty line, no empty charts", async () => {
    const team = async (progress: AtoRecord[]) => {
      const c = new AtoController(courses(), memoryHost(seed(progress)).host, { view: "team" });
      await settle();
      const root = top(c).root;
      c.dispose();
      const [stats] = findAll(root, "Stats");
      const [table] = findAll(root, "Table");
      return {
        stats: stats?.items.map((i) => i.value),
        charts: findAll(root, "Chart").map((ch) => [ch.title, ch.points.map((pt) => [pt.label, pt.value])]),
        rows: table?.rows.length,
        empty: table?.empty?.type === "Empty" ? table.empty.title : null,
      };
    };
    expect(await team([])).toEqual({
      stats: ["0", "0", "0"],
      charts: [],
      rows: 0,
      empty: "Nobody has watched a lesson yet",
    });
    // Only watching, nothing completed yet: the activity lists it, and still no chart of what was completed.
    const watching = mine("p1", "spring", { position: 30, percent: 5 });
    expect(await team([watching])).toMatchObject({ stats: ["1", "0", expect.any(String)], charts: [], rows: 1 });
    // Once a lesson is completed, who completed what and in which course, by the course's own title.
    const done = mine("p2", "big-buck-bunny", { position: 600, percent: 100, done: true });
    expect(await team([watching, done])).toMatchObject({
      stats: ["1", "1", expect.any(String)],
      charts: [
        ["Who completed the most", [["Ana", 1]]],
        ["Completed by course", [["Telling a story without words", 1]]],
      ],
      rows: 2,
    });
  });

  test("every screen draws with no formula going wrong, in both languages", async () => {
    const progress = [
      mine("p1", "big-buck-bunny", { position: 600, percent: 100, done: true }),
      mine("p2", "spring", { position: 30, percent: 5 }, at(2)),
    ];
    const errors: string[] = [];
    const entries: { view: string; params?: ViewParams }[] = [
      { view: "courses" },
      { view: "course", params: { id: "storytelling" } },
      lessonPage("spring"),
      lessonPage("sintel-trailer", "trailers"),
      { view: "team" },
    ];
    for (const locale of ["en", "pt-BR"]) {
      const m = memoryHost({ courses: content("courses", locale), lessons: content("lessons", locale), progress });
      for (const entry of entries) {
        const c = new AtoController(
          courses(),
          {
            ...m.host,
            locales: [locale],
            onFormulaError: (error, source) => errors.push(`${locale} ${entry.view}: ${source}: ${String(error)}`),
          },
          entry,
        );
        await settle();
        expect(top(c).loading).toBe(false);
        expect(top(c).root).not.toBeNull();
        c.dispose();
      }
    }
    expect(errors).toEqual([]);
  });
});
