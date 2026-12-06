import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capture, type Manifest, pngSize, type Shot, storiesOf, storyUrl } from "./capture";
import { LONG_TEXT, MODES } from "./modes";

const SITE = join(import.meta.dir, "fixture");

test("the stories of an index: no docs pages, narrowed by id or by title and name", () => {
  const index = JSON.parse(readFileSync(join(SITE, "index.json"), "utf8"));
  expect(storiesOf(index).map((s) => s.id)).not.toContain("fixture-plain--docs");
  expect(storiesOf(index)).toHaveLength(6);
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

    // The menu opens outside the root, down to 640 px, and the picture reaches it, with its margin.
    const menu = by["fixture-menu--open"]?.["light-1280"] as Extract<Shot, { hash: string }>;
    expect(menu.height).toBeGreaterThanOrEqual(640 + 24);
    const plain = by["fixture-plain--plain"]?.["light-1280"] as Extract<Shot, { hash: string }>;
    expect(plain.height).toBeLessThan(400);
    const phone = by["fixture-plain--plain"]?.["light-390"] as Extract<Shot, { hash: string }>;
    expect(phone.width).toBe(390 * 2);

    expect(a.environment.chrome).toMatch(/Chrome/);
    expect(a.modes.map((m) => m.id)).toEqual([...MODES.map((m) => m.id), "de-390"]);
  } finally {
    for (const out of outs) rmSync(out, { recursive: true, force: true });
  }
}, 240_000);
