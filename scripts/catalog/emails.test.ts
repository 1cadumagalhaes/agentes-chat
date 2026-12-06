import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { EMAIL_SAMPLES } from "../../packages/engine/test/email-samples";
import { ART_BASE, EMAILS, renderSample, sampleFor } from "./emails";

const repo = resolve(import.meta.dir, "../..");
const storiesDir = join(repo, "apps/web/stories/emails");
const stories = readdirSync(storiesDir)
  .filter((f) => f.endsWith(".stories.tsx"))
  .flatMap((f) => [...readFileSync(join(storiesDir, f), "utf8").matchAll(/\bemail\("([^"]+)"\)/g)].map((m) => m[1]));

describe("email stories", () => {
  // The engine's own test holds EMAIL_SAMPLES to every kind of `EmailTemplate`; a feedback is rendered apart.
  test("every kind of email the server sends has a story", () => {
    const kinds = new Set([...Object.values(EMAIL_SAMPLES).map((t) => t.kind), "feedback"]);
    const pictured = new Set(Object.keys(EMAILS).map((id) => sampleFor(id, "en").kind));
    expect([...kinds].filter((k) => !pictured.has(k))).toEqual([]);
  });

  test("every email has one story, and every story an email", () => {
    expect([...stories].sort()).toEqual(Object.keys(EMAILS).sort());
  });

  test("pictures and the font come from the repository's own files", () => {
    for (const id of Object.keys(EMAILS)) {
      const html = renderSample(id, "de");
      expect(html).not.toMatch(/undefined|NaN/);
      for (const [, url] of html.matchAll(/(?:src="|url\(')([^"']+)/g)) {
        expect(url?.startsWith(ART_BASE)).toBe(true);
        expect(existsSync(join(repo, "apps/web/public", url as string))).toBe(true);
      }
    }
  });
});
