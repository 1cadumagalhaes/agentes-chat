import { expect, test } from "bun:test";
import { countBy, jsxProps } from "./jsx-scan";
import { cssText, files, ratchet, read } from "./ratchet";

/*
 * Where the app still works around the kit, held at today's count file by file (`ratchets/`): a file's count may
 * only go down. Each test's name says what to write instead.
 */
const APP_CSS = [...files("apps/web/src/**/*.css"), ...files("apps/desktop/src/**/*.css")];
const SHEETS = [...APP_CSS, ...files("packages/ui/src/styles/*.css", (p) => p.endsWith("/tokens.css"))];
const APP_TSX = [...files("apps/web/src/**/*.tsx"), ...files("apps/desktop/src/**/*.tsx")];

/** Each selector of a sheet's style rules (at-rule preludes left out). */
const selectors = (css: string) =>
  [...css.matchAll(/([^{};]+)\{/g)]
    .map((m) => (m[1] ?? "").trim())
    .filter((s) => !s.startsWith("@"))
    .flatMap((s) => s.split(","));

/** The documented widths (responsive.css): 640, 760 and 1199, and the first px past each. em and rem are always off. */
const BREAKPOINTS = new Set(["640px", "641px", "760px", "761px", "1199px", "1200px"]);
/* The lookahead leaves `width` unconsumed, so both bounds of `641px <= width < 900px` are read. */
const WIDTH = /width\s*(?::|[<>]=?)\s*(\d+(?:\.\d+)?(?:px|r?em))|(\d+(?:\.\d+)?(?:px|r?em))\s*[<>]=?\s*(?=width)/g;

test("app CSS never names a kit class (.ac-*) in a selector: give the kit component a prop or variant, or style a class of the app", () => {
  const kit = countBy(APP_CSS, cssText, (css) => selectors(css).filter((s) => /\.ac-[\w-]/.test(s)).length);
  expect(ratchet("kit-boundary", kit)).toEqual([]);
});

test("no raw <button>, <input>, <textarea> or clickable div/span/li/tr: use the kit's Button, fields and rows", () => {
  const raw = countBy(
    APP_TSX,
    read,
    (s) =>
      (s.match(/<(button|input|textarea)(?=[\s/>])/g)?.length ?? 0) +
      ["div", "span", "li", "tr"].flatMap((tag) => jsxProps(s, tag)).filter((p) => /\bonClick=/.test(p)).length,
  );
  expect(ratchet("raw-elements", raw)).toEqual([]);
});

test("a font or font-size in raw px or rem only goes away: use a --text-* token from tokens.css", () => {
  const type = countBy(
    SHEETS,
    cssText,
    (css) => css.match(/(?:^|[;{\s])font(?:-size)?\s*:[^;{}]*\d(?:px|rem)\b/g)?.length ?? 0,
  );
  expect(ratchet("type-raw", type)).toEqual([]);
});

test("a width query off 640/760/1199 (and 641/761/1200) only goes away: use one of the documented breakpoints", () => {
  const off = countBy(
    SHEETS,
    cssText,
    (css) =>
      [...css.matchAll(/@media([^{]*)\{/g)].filter((m) =>
        [...(m[1] ?? "").matchAll(WIDTH)].some((w) => !BREAKPOINTS.has(w[1] ?? w[2] ?? "")),
      ).length,
  );
  expect(ratchet("breakpoints", off)).toEqual([]);
});
