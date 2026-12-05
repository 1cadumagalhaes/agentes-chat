import { describe, expect, test } from "bun:test";
import { type Bundle, readPackage } from "../src/bundle";
import { issueLine } from "../src/issues";
import type { RButton, RFrame, RNode, RVideo } from "../src/nodes";
import { AtoController, type WriteOptions } from "../src/runtime";
import type { NodeSpec, ViewSpec } from "../src/view";
import { files, MANIFEST, type MemoryHost, memoryHost, SCHEMA, settle, view } from "./helpers";

/**
 * A video's `progress` and `end` (ADR 0275 §11), driven the way a renderer drives them: through the drawn node's
 * `report`. Each save reads the view's data again, runs one at a time per video, and outlives the screen it started on.
 */

const FILE = "https://cdn.acme.example/v/intro.mp4";
const OTHER = "https://cdn.acme.example/v/next.mp4";

const MEDIA_SCHEMA = {
  ...SCHEMA,
  tables: {
    ...SCHEMA.tables,
    progress: {
      label: "Progress",
      item: "Progress",
      title: "video",
      fields: {
        video: { type: "text", label: "Video", required: true },
        position: { type: "number", label: "Position" },
        duration: { type: "number", label: "Duration" },
        percent: { type: "number", label: "Percent" },
        done: { type: "boolean", label: "Done", default: false },
      },
    },
  },
};

/** Where the person is, in one record per video: the first save inserts it, the next ones update it. */
const SAVE = {
  if: "=isEmpty(data.mine)",
  // biome-ignore lint/suspicious/noThenProperty: an Ato `if` action names its branches `then` and `else` (ADR 0275).
  then: {
    "data.insert": "progress",
    values: { video: "=state.pick", position: "=position", duration: "=duration", percent: "=percent" },
  },
  else: {
    "data.update": "progress",
    id: "=data.mine[0].id",
    values: { position: "=position", duration: "=duration", percent: "=percent" },
  },
};

interface LessonOptions {
  progress?: unknown;
  end?: unknown;
  /** More on the page, after the video. */
  more?: unknown[];
}

/** A screen with one video, picked by its state, and whatever else a test puts after it. */
function lesson({ progress = SAVE, end = { toast: "Finished" }, more = [] }: LessonOptions = {}) {
  return view(
    {
      type: "Page",
      title: "Lesson",
      children: [{ type: "Video", source: "=state.pick", on: { progress, end } }, ...more],
    },
    { state: { pick: FILE }, data: { mine: { from: "progress", where: { video: "=state.pick" }, limit: 1 } } },
  );
}

/** A page that opens the lesson over it, as a sheet. */
const course = view({
  type: "Page",
  title: "Course",
  children: [{ type: "Button", label: "Watch", on: { press: { open: "lesson" } } }],
});

function bundleOf(views: Record<string, unknown>): Bundle {
  const read = readPackage(
    files({
      "extension.json": MANIFEST,
      "data/schema.json": MEDIA_SCHEMA,
      ...Object.fromEntries(Object.entries(views).map(([name, v]) => [`views/${name}.json`, v])),
    }),
  );
  if (!read.ok) throw new Error(read.issues.map(issueLine).join("\n"));
  return read.bundle;
}

/** The bundle with other events on its home's first node: what the check refuses, the runtime must refuse too. */
function withEvents(bundle: Bundle, on: Record<string, unknown>): Bundle {
  const home = bundle.views.home as ViewSpec;
  const [first, ...rest] = home.root.children as NodeSpec[];
  const root: NodeSpec = { ...home.root, children: [{ ...(first as NodeSpec), on }, ...rest] };
  return { ...bundle, views: { ...bundle.views, home: { ...home, root } } };
}

async function open(views: Record<string, unknown>, seed: Record<string, Record<string, unknown>[]> = {}) {
  const m = memoryHost(seed);
  const c = new AtoController(bundleOf(views), m.host, { view: "home" });
  await settle();
  return { m, c };
}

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

/** The video on the top screen, as the app drew it last. */
function video(c: AtoController): RVideo {
  const node = findAll(top(c).root, "Video")[0];
  if (!node) throw new Error("expected a video");
  return node;
}

const press = (c: AtoController) => (findAll(top(c).root, "Button")[0] as RButton).press();

/** A second at a time, after `from` up to `to`, as a player's time updates come. */
function watch(v: RVideo, from: number, to: number) {
  for (let s = from + 1; s <= to; s++) v.report({ type: "time", position: s, duration: 600 });
}

const insert = (position: number, percent: number, video = FILE) => ({
  op: "insert" as const,
  table: "progress",
  values: { video, position, duration: 600, percent },
});

describe("drawing a video", () => {
  test("a file, a site's video and an address that is neither, each with where it starts", async () => {
    const { m, c } = await open({
      home: view(
        {
          type: "Page",
          title: "Videos",
          children: [
            { type: "Video", source: ` ${FILE}#t=30 `, title: "Intro" },
            { type: "Video", source: `${FILE}#t=30`, start: 0 },
            { type: "Embed", source: "https://youtu.be/dQw4w9WgXcQ?t=90" },
            { type: "Embed", source: "=state.url", start: "=state.at" },
          ],
        },
        { state: { url: "https://acme.example/talk", at: 12.9 } },
      ),
    });
    const [intro, again] = findAll(top(c).root, "Video");
    const [site, other] = findAll(top(c).root, "Embed");
    expect(intro).toMatchObject({
      source: `${FILE}#t=30`,
      file: { url: FILE, shown: "cdn.acme.example/v/intro.mp4", host: "cdn.acme.example", start: 30 },
      address: `${FILE}#t=30`,
      title: "Intro",
      start: 30,
    });
    // The view's own start wins, 0 included.
    expect(again).toMatchObject({ title: null, start: 0 });
    expect(site).toMatchObject({ video: { provider: "youtube", id: "dQw4w9WgXcQ", hash: null, start: 90 }, start: 90 });
    expect(other).toMatchObject({ video: null, address: "https://acme.example/talk", start: 12 });
    // Drawing reports nothing.
    expect(m.writes).toEqual([]);
    c.dispose();
  });
});

describe("progress (ADR 0275 §11)", () => {
  test("ten seconds watched save where the person is", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 9);
    await settle();
    expect(m.writes).toEqual([]);
    watch(v, 9, 10);
    await settle();
    expect(m.writes).toEqual([insert(10, 1)]);
    c.dispose();
  });

  test("a jump is a seek, not time watched", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    const positions = () => m.writes.map((w) => w.values?.position);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 20);
    await settle();
    expect(positions()).toEqual([10, 20]);
    v.report({ type: "time", position: 200, duration: 600 });
    watch(v, 200, 209);
    await settle();
    expect(positions()).toEqual([10, 20]);
    watch(v, 209, 210);
    await settle();
    expect(positions()).toEqual([10, 20, 210]);
    c.dispose();
  });

  test("a pause saves only when the video moved, in whole seconds", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    // Play, then pause a moment later: a player says a fraction of a second on, the same place in whole seconds.
    v.report({ type: "play", position: 30, duration: 600 });
    v.report({ type: "time", position: 30.25, duration: 600 });
    v.report({ type: "pause", position: 30.4, duration: 600 });
    await settle();
    expect(m.writes).toEqual([]);
    v.report({ type: "play", position: 30.4, duration: 600 });
    watch(v, 30, 33);
    v.report({ type: "pause", position: 33.2, duration: 600 });
    await settle();
    expect(m.writes).toEqual([insert(33, 5)]);
    c.dispose();
  });

  test("a length still unknown is saved as 0, and the end as 100%", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    v.report({ type: "play", position: 0, duration: null });
    for (let s = 1; s <= 5; s++) v.report({ type: "time", position: s, duration: null });
    v.report({ type: "pause", position: 5, duration: null });
    await settle();
    v.report({ type: "end", duration: null });
    await settle();
    expect(m.writes.map((w) => [w.op, w.values])).toEqual([
      ["insert", { video: FILE, position: 5, duration: 0, percent: 0 }],
      ["update", { position: 5, duration: 0, percent: 100 }],
    ]);
    c.dispose();
  });

  test("a place that isn't a time of the video moves nothing", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    for (const position of [Number.NaN, -1, 90_000, Number.POSITIVE_INFINITY]) {
      v.report({ type: "time", position, duration: 600 });
      v.report({ type: "pause", position, duration: 600 });
    }
    await settle();
    expect(m.writes).toEqual([]);
    // Still at 0 and playing: ten seconds from there save as usual.
    watch(v, 0, 10);
    await settle();
    expect(m.writes).toEqual([insert(10, 1)]);
    c.dispose();
  });

  test("the end saves 100% and runs end once, until a replay", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    const saved = () => m.writes.map((w) => `${w.op} ${w.values?.position}/${w.values?.percent}`);
    v.report({ type: "play", position: 0, duration: 600 });
    v.report({ type: "end", duration: 600 });
    await settle();
    expect(saved()).toEqual(["insert 600/100"]);
    expect(m.toasts).toEqual(["Finished"]);

    v.report({ type: "end", duration: 600 });
    await settle();
    expect(saved()).toEqual(["insert 600/100"]);
    expect(m.toasts).toEqual(["Finished"]);

    // A replay from the start.
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    v.report({ type: "end", duration: 600 });
    await settle();
    expect(saved()).toEqual(["insert 600/100", "update 10/1", "update 600/100"]);
    expect(m.toasts).toEqual(["Finished", "Finished"]);

    // A replay whose `play` still says the end position: its time going back from 0 un-ends it.
    v.report({ type: "play", position: 600, duration: 600 });
    v.report({ type: "time", position: 0, duration: 600 });
    watch(v, 0, 10);
    v.report({ type: "end", duration: 600 });
    await settle();
    expect(saved()).toEqual(["insert 600/100", "update 10/1", "update 600/100", "update 10/1", "update 600/100"]);
    expect(m.toasts).toEqual(["Finished", "Finished", "Finished"]);
    c.dispose();
  });

  test("one run at a time per video: a newer place replaces one still waiting", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    m.hold();
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    await settle();
    watch(v, 10, 20);
    watch(v, 20, 30);
    await settle();
    expect(m.writes.map((w) => w.values?.position)).toEqual([10]);
    m.release();
    await settle();
    expect(m.writes.map((w) => [w.op, w.values?.position])).toEqual([
      ["insert", 10],
      ["update", 30],
    ]);
    c.dispose();
  });

  test("an end waiting to run is never replaced by a newer place", async () => {
    const { m, c } = await open({
      home: lesson({ end: { "data.update": "progress", id: "=data.mine[0].id", values: { done: true } } }),
    });
    const v = video(c);
    m.hold();
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    await settle();
    v.report({ type: "end", duration: 600 });
    // Played again from the start before the first save finished: ten more seconds.
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    m.release();
    await settle();
    expect(m.writes.map((w) => [w.op, w.values])).toEqual([
      ["insert", { video: FILE, position: 10, duration: 600, percent: 1 }],
      ["update", { position: 600, duration: 600, percent: 100 }],
      ["update", { done: true }],
      ["update", { position: 10, duration: 600, percent: 1 }],
    ]);
    c.dispose();
  });

  test("a failed save with a newer place waiting: that place is saved once, never again after it", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    m.hold();
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    await settle();
    watch(v, 10, 20);
    m.failNext(new Error("offline"));
    m.release();
    await settle();
    // Paused and left where the waiting save put it: nothing new to write.
    v.report({ type: "pause", position: 20, duration: 600 });
    v.report({ type: "leave" });
    await settle();
    expect(m.writes.map((w) => [w.op, w.values?.position])).toEqual([
      ["insert", 10],
      ["insert", 20],
    ]);
    expect(m.tables.get("progress")).toMatchObject([{ video: FILE, position: 20 }]);
    expect(m.failures).toHaveLength(1);
    c.dispose();
  });

  test("each run reads the view's data again: two saves in a row insert once, then update", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    watch(v, 10, 20);
    await settle();
    expect(m.writes.map((w) => [w.op, w.values?.position])).toEqual([
      ["insert", 10],
      ["update", 20],
    ]);
    expect(m.tables.get("progress")).toHaveLength(1);
    c.dispose();
  });

  test("a run saves the video that played, even after the screen picked another", async () => {
    const { m, c } = await open({
      home: lesson({ more: [{ type: "Button", label: "Next", on: { press: { set: { pick: OTHER } } } }] }),
    });
    const first = video(c);
    first.report({ type: "play", position: 0, duration: 600 });
    watch(first, 0, 5);
    press(c);
    await settle();
    expect(video(c).source).toBe(OTHER);
    // The renderer lets the first video go once its source changed.
    first.report({ type: "leave" });
    await settle();
    expect(m.writes).toEqual([insert(5, 0)]);
    c.dispose();
  });

  test("a run reads the view's data with the state of the video that played", async () => {
    // The first video has its record; the one picked next has none, so a read with the screen's state now would
    // insert one for it.
    const { m, c } = await open(
      { home: lesson({ more: [{ type: "Button", label: "Next", on: { press: { set: { pick: OTHER } } } }] }) },
      { progress: [{ video: FILE, position: 0, duration: 600, percent: 0 }] },
    );
    const first = video(c);
    first.report({ type: "play", position: 0, duration: 600 });
    watch(first, 0, 5);
    press(c);
    await settle();
    first.report({ type: "leave" });
    await settle();
    expect(m.writes).toEqual([
      { op: "update", table: "progress", id: "s1", values: { position: 5, duration: 600, percent: 0 } },
    ]);
    c.dispose();
  });

  test("closing the screen saves what was watched since the last save", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 5);
    c.dispose();
    await settle();
    expect(m.writes).toEqual([insert(5, 0)]);
  });

  test("after its screen closes, a video's runs only save records", async () => {
    const { m, c } = await open({
      home: course,
      lesson: lesson({
        end: [{ toast: "Finished" }, { "data.update": "progress", id: "=data.mine[0].id", values: { done: true } }],
      }),
    });
    press(c);
    await settle();
    expect(top(c).view).toBe("lesson");
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    await settle();
    v.report({ type: "end", duration: 600 });
    top(c).close();
    await settle();
    expect(top(c).view).toBe("home");
    expect(m.toasts).toEqual([]);
    expect(m.tables.get("progress")).toMatchObject([{ video: FILE, position: 600, percent: 100, done: true }]);
    c.dispose();
  });

  test("progress never asks; end may, while its screen is open", async () => {
    const m = memoryHost();
    const bundle = withEvents(bundleOf({ home: lesson() }), {
      progress: { "data.insert": "progress", values: { video: "=state.pick" }, confirm: "Save where you are?" },
      end: { toast: "Finished", confirm: "Mark it finished?" },
    });
    const c = new AtoController(bundle, m.host, { view: "home" });
    await settle();
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    await settle();
    expect(m.writes).toEqual([]);
    expect(m.confirms).toEqual([]);
    v.report({ type: "end", duration: 600 });
    await settle();
    expect(m.writes).toEqual([]);
    expect(m.confirms).toEqual([{ text: "Mark it finished?", body: null, action: null, op: null, danger: false }]);
    expect(m.toasts).toEqual(["Finished"]);
    c.dispose();
  });

  test("progress never deletes: that would stop to ask", async () => {
    const m = memoryHost({ progress: [{ video: FILE, position: 0 }] });
    const bundle = withEvents(bundleOf({ home: lesson() }), {
      progress: { "data.delete": "progress", id: "=data.mine[0].id" },
    });
    const c = new AtoController(bundle, m.host, { view: "home" });
    await settle();
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    await settle();
    expect(m.writes).toEqual([]);
    expect(m.confirms).toEqual([]);
    expect(m.tables.get("progress")).toHaveLength(1);
    c.dispose();
  });

  test("a video never starts an agent, even in a package the checker never saw: only a press does (ADR 0275)", async () => {
    const m = memoryHost();
    let started = 0;
    m.host.agentRun = async () => {
      started++;
      return true;
    };
    const run = { "agent.run": "Sum up this lesson", apply: { toast: "=answer" } };
    const bundle = withEvents(bundleOf({ home: lesson() }), {
      progress: [{ "data.insert": "progress", values: { video: "=state.pick" } }, run],
      end: [{ toast: "Finished" }, run, { toast: "Never after it" }],
    });
    const c = new AtoController(bundle, m.host, { view: "home" });
    await settle();
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    await settle();
    // progress ran (its save landed) and stopped at agent.run.
    expect(m.writes.length).toBeGreaterThan(0);
    v.report({ type: "end", duration: 600 });
    await settle();
    expect(m.toasts).toEqual(["Finished"]);
    expect(started).toBe(0);
    c.dispose();
  });

  test("a failed save is told once per video, and tried again at the next one", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    for (const at of [10, 20, 30]) {
      m.failNext(new Error("offline"));
      watch(v, at - 10, at);
      await settle();
    }
    expect(m.writes).toHaveLength(3);
    expect(m.failures.map((f) => [f.kind, (f.error as Error).message])).toEqual([["write", "offline"]]);
    watch(v, 30, 40);
    await settle();
    expect(m.tables.get("progress")).toMatchObject([{ video: FILE, position: 40 }]);
    expect(m.failures).toHaveLength(1);
    c.dispose();
  });

  test("after its screen closes, a failed save tells no one", async () => {
    const { m, c } = await open({ home: course, lesson: lesson() });
    press(c);
    await settle();
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 5);
    m.failNext(new Error("offline"));
    top(c).close();
    await settle();
    expect(m.writes).toEqual([insert(5, 0)]);
    expect(m.failures).toEqual([]);
    c.dispose();
  });

  test("a video's writes outlive the page; a press's don't need to", async () => {
    const insertNote = { "data.insert": "progress", values: { video: "note" } };
    const note = { type: "Button", label: "Note", on: { press: insertNote } };
    const { m, c } = await open({ home: lesson({ more: [note] }) });
    const sent = optionsOf(m);
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    await settle();
    press(c);
    await settle();
    expect(m.writes.map((w) => w.values?.video)).toEqual([FILE, "note"]);
    expect(sent).toEqual([{ keepalive: true }, undefined]);
    c.dispose();
  });

  test("leaving without moving saves nothing, and nothing is heard once the screen is gone", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    v.report({ type: "leave" });
    await settle();
    expect(m.writes).toEqual([]);
    c.dispose();
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    v.report({ type: "end", duration: 600 });
    await settle();
    expect(m.writes).toEqual([]);
    expect(m.toasts).toEqual([]);
  });
});

describe("the app going out of sight or away (ADR 0275 §11)", () => {
  test("a video that moved saves its place before the call returns, once, in a write outliving the page", async () => {
    const { m, c } = await open({ home: lesson() });
    const sent = optionsOf(m);
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 5);
    await settle();
    expect(m.writes).toEqual([]);
    // A page being closed may not run another task: the write is on its way when the call returns.
    c.saveVideos();
    expect(m.writes).toEqual([insert(5, 0)]);
    expect(sent).toEqual([{ keepalive: true }]);
    // The page hidden, then closing (both are heard): nothing moved since, nothing new is written.
    c.saveVideos();
    await settle();
    // Leaving the screen afterwards: that place is saved already.
    c.dispose();
    await settle();
    expect(m.writes).toEqual([insert(5, 0)]);
  });

  test("back in sight, the video goes on saving from where it was saved", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 4);
    c.saveVideos();
    await settle();
    watch(v, 4, 13);
    await settle();
    expect(m.writes.map((w) => [w.op, w.values?.position])).toEqual([["insert", 4]]);
    watch(v, 13, 14);
    await settle();
    expect(m.writes.map((w) => [w.op, w.values?.position])).toEqual([
      ["insert", 4],
      ["update", 14],
    ]);
    expect(m.tables.get("progress")).toHaveLength(1);
    c.dispose();
  });

  test("nothing moved, nothing saved; and once the screen is gone, nothing is heard", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    c.saveVideos();
    await settle();
    expect(m.writes).toEqual([]);
    watch(v, 0, 5);
    c.dispose();
    await settle();
    expect(m.writes).toEqual([insert(5, 0)]);
    c.saveVideos();
    await settle();
    expect(m.writes).toEqual([insert(5, 0)]);
  });

  test("a save still reading stops waiting and carries the newer place, in one write", async () => {
    const { m, c } = await open({ home: lesson() });
    const sent = optionsOf(m);
    const reads = holdReads(m);
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    // Ten seconds: a save that reads the view's data again first, and that read doesn't answer.
    watch(v, 0, 10);
    await settle();
    expect(m.writes).toEqual([]);
    watch(v, 10, 14);
    c.saveVideos();
    await settle();
    expect(m.writes).toEqual([insert(14, 2)]);
    expect(sent).toEqual([{ keepalive: true }]);
    // The read answers late: nothing more is written for it.
    reads.release();
    await settle();
    expect(m.writes).toEqual([insert(14, 2)]);
    c.dispose();
  });

  test("with a read still due after a save, it reads first: the record that save made is found", async () => {
    const { m, c } = await open({ home: lesson() });
    const v = video(c);
    v.report({ type: "play", position: 0, duration: 600 });
    watch(v, 0, 10);
    await settle();
    // The insert landed; the screen reads its data again a moment later, so what it shows has no record yet.
    expect(m.writes).toEqual([insert(10, 1)]);
    watch(v, 10, 13);
    c.saveVideos();
    await settle();
    expect(m.writes.map((w) => [w.op, w.values?.position])).toEqual([
      ["insert", 10],
      ["update", 13],
    ]);
    expect(m.tables.get("progress")).toHaveLength(1);
    c.dispose();
  });

  test("a video another one replaced on the screen is saved with the state it played in", async () => {
    // The first video has its record; the one picked next has none: what the screen shows now would insert one.
    const { m, c } = await open(
      { home: lesson({ more: [{ type: "Button", label: "Next", on: { press: { set: { pick: OTHER } } } }] }) },
      { progress: [{ video: FILE, position: 0, duration: 600, percent: 0 }] },
    );
    const first = video(c);
    first.report({ type: "play", position: 0, duration: 600 });
    watch(first, 0, 5);
    press(c);
    await settle();
    // Gone away before the renderer let the first video go.
    c.saveVideos();
    await settle();
    expect(m.writes).toEqual([
      { op: "update", table: "progress", id: "s1", values: { position: 5, duration: 600, percent: 0 } },
    ]);
    c.dispose();
  });
});

/** How each write went out (`WriteOptions`), in order. */
function optionsOf(m: MemoryHost): (WriteOptions | undefined)[] {
  const sent: (WriteOptions | undefined)[] = [];
  const write = m.host.write.bind(m.host);
  m.host.write = (input, options) => {
    sent.push(options);
    return write(input, options);
  };
  return sent;
}

/** Reads wait until `release()`. */
function holdReads(m: MemoryHost) {
  const waiting: (() => void)[] = [];
  let held = true;
  const query = m.host.query.bind(m.host);
  m.host.query = async (input) => {
    if (held) await new Promise<void>((resolve) => waiting.push(resolve));
    return query(input);
  };
  return {
    release: () => {
      held = false;
      for (const resolve of waiting.splice(0)) resolve();
    },
  };
}
