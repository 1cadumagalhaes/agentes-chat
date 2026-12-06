import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capture, type Manifest, pngSize, type Shot, storiesOf, storyUrl, trimmed } from "./capture";
import { LONG_TEXT, MODES } from "./modes";
import { contentBox, decode } from "./png";

const SITE = join(import.meta.dir, "fixture");

test("the stories of an index: no docs pages, narrowed by id or by title and name", () => {
  const index = JSON.parse(readFileSync(join(SITE, "index.json"), "utf8"));
  expect(storiesOf(index).map((s) => s.id)).not.toContain("fixture-plain--docs");
  expect(storiesOf(index)).toHaveLength(9);
  expect(storiesOf(index, "Fixture/Motion/*").map((s) => s.id)).toEqual([
    "fixture-motion--animated",
    "fixture-motion--restless",
  ]);
  expect(storiesOf(index, "fixture-menu--*").map((s) => s.id)).toEqual(["fixture-menu--open"]);
});

test("a story's page carries its theme, and its language when it isn't English", () => {
  expect(storyUrl("http://x", "kit-button--primary", MODES[1] as (typeof MODES)[number])).toBe(
    "http://x/iframe.html?id=kit-button--primary&viewMode=story&globals=theme:dark",
  );
  expect(storyUrl("http://x", "a--b", LONG_TEXT)).toEndWith("globals=theme:light;locale:de");
});

test("a PNG's size from its header", () => {
  const png = new Uint8Array(24);
  new DataView(png.buffer).setUint32(16, 390);
  new DataView(png.buffer).setUint32(20, 844);
  expect(pngSize(png)).toEqual({ width: 390, height: 844 });
});

test("a trimmed box: whole CSS px outward of what is drawn at scale 2, 24 px around, never past the first box", () => {
  const clip = { x: 0, y: 10, width: 390, height: 300 };
  expect(trimmed(clip, { x: 61, y: 61, width: 99, height: 40 }, 2)).toEqual({ x: 6, y: 16, width: 98, height: 69 });
  expect(trimmed(clip, { x: 4, y: 0, width: 760, height: 590 }, 2)).toBeNull();
  expect(trimmed(clip, "flat", 2)).toBeNull();
  expect(trimmed(clip, null, 2)).toBeNull();
});

test("the fixture catalog: the same hashes twice, the broken and the restless recorded, portals and themes seen", async () => {
  const outs = [mkdtempSync(join(tmpdir(), "catalog-a-")), mkdtempSync(join(tmpdir(), "catalog-b-"))];
  try {
    const started = Date.now();
    const a = await capture({ site: SITE, out: outs[0] as string, browsers: 2 });
    const pictures = a.stories.reduce((n, s) => n + Object.keys(s.shots).length, 0);
    console.log(
      `${pictures} pictures in ${Date.now() - started} ms, ${Math.round((Date.now() - started) / pictures)} ms each`,
    );
    const b = await capture({ site: SITE, out: outs[1] as string, browsers: 2 });
    const shots = (m: Manifest) => Object.fromEntries(m.stories.map((s) => [s.id, s.shots]));
    expect(shots(b)).toEqual(shots(a));

    const by = shots(a);
    const hash = (id: string, mode: string) => (by[id]?.[mode] as { hash: string } | undefined)?.hash;
    for (const id of [
      "fixture-plain--plain",
      "fixture-part--small",
      "fixture-empty--nothing",
      "fixture-shell--screen",
      "fixture-motion--animated",
      "fixture-canvas--random",
      "fixture-menu--open",
    ]) {
      for (const mode of MODES) {
        expect(existsSync(join(outs[0] as string, "pictures", `${hash(id, mode.id)}.png`))).toBe(true);
      }
    }
    for (const mode of MODES) {
      expect(by["fixture-broken--throws"]?.[mode.id]).toEqual({ error: expect.stringContaining("Acme exploded") });
      expect(by["fixture-motion--restless"]?.[mode.id]).toEqual({ unstable: true });
    }
    expect(hash("fixture-plain--plain", "light-1280")).not.toBe(hash("fixture-plain--plain", "dark-1280"));
    expect(Object.keys(by["fixture-plain--plain"] ?? {})).toContain("de-390");
    expect(Object.keys(by["fixture-menu--open"] ?? {})).not.toContain("de-390");

    // The menu opens outside the root, down to 640 px and right to 320 px, and the picture reaches it, with its margin.
    const menu = by["fixture-menu--open"]?.["light-1280"] as Extract<Shot, { hash: string }>;
    expect(menu).toMatchObject({ height: 640 + 24, width: 320 + 24 });
    const plain = by["fixture-plain--plain"]?.["light-1280"] as Extract<Shot, { hash: string }>;
    expect(plain.height).toBeLessThan(400);

    type Taken = Extract<Shot, { hash: string }>;
    const part = by["fixture-part--small"]?.["light-1280"] as Taken;
    expect(part.width).toBeLessThan(1280);
    const drawn = contentBox(decode(readFileSync(join(outs[0] as string, "pictures", `${part.hash}.png`))));
    expect(drawn).toEqual({ x: 24, y: 24, width: part.width - 48, height: part.height - 48 });

    // Nothing drawn: flat, and kept whole, which also shows the phone's scale of 2.
    expect(by["fixture-empty--nothing"]?.["light-1280"]).toMatchObject({ width: 1280, flat: true });
    expect(by["fixture-empty--nothing"]?.["light-390"]).toMatchObject({ width: 390 * 2, flat: true });
    expect(by["fixture-plain--plain"]?.["light-1280"]).not.toHaveProperty("flat");

    // The shell's corners differ, and its pane's content below the window is not on the page.
    expect(by["fixture-shell--screen"]?.["light-1280"]).toMatchObject({ width: 1280, height: 800 });
    expect(by["fixture-shell--screen"]?.["light-390"]).toMatchObject({ width: 390 * 2, height: 844 * 2 });

    expect(a.environment.chrome).toMatch(/Chrome/);
    expect(a.modes.map((m) => m.id)).toEqual([...MODES.map((m) => m.id), "de-390"]);
  } finally {
    for (const out of outs) rmSync(out, { recursive: true, force: true });
  }
}, 240_000);
