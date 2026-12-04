import { expect, test } from "bun:test";
import { builtCss, declarations, topLevel } from "./built-css";

test("what ships: the agent's foot on the card, its face with the same room over, under and beside it; a number's trend takes the card's free height", async () => {
  const css = topLevel(await builtCss());
  const last = (selector: string, property: string) =>
    declarations(css, selector)
      .filter(([p]) => p === property)
      .at(-1)?.[1];
  const px = (v: string | undefined) => Number.parseFloat(v ?? "NaN");
  // On the card itself, no band of its own: only the hairline over it, as the foot's first pixel.
  expect(last(".wg__say", "background")).toBeUndefined();
  expect(last(".wg__say", "box-shadow")).toBe("inset 0 1px 0 var(--line2)");
  // The face (24) has 16 over it (under the hairline), 16 under it and 16 beside it; the words keep the card's 20.
  const [top = 0, right, bottom = 0, left] = (last(".wg__say", "padding") ?? "").split(" ").map(px);
  const room = (px(last(".wg__say", "height")) - top - bottom - 24) / 2;
  expect({ top, room, left, right }).toEqual({ top: 1, room: 16, left: 16, right: 20 });
  // Nothing nudges the face off the middle.
  expect(last(".wg__sayface", "top")).toBeUndefined();
  // A failure's or a wait's foot: the same line and the same room, as tall as its words need.
  expect(last(".wg__foot--note", "background")).toBeUndefined();
  expect(last(".wg__foot--note", "padding")).toBe("17px 20px 16px 16px");
  expect(last(".wg__foot--note", "min-height")).toBe(last(".wg__say", "height"));
  // A number's trend takes the card's free height (the number over it keeps its own) and ends 10 over the hairline.
  expect(last(".wg__body:has(+.wg__bleed)", "flex")).toBe("none");
  expect(last(".wg__bleed", "margin")).toBe("8px 0 10px");
  expect(last(".wg__bleed .wk-spark", "margin")).toBe("0");
  expect(last(".wg__bleed .wk-spark", "flex")).toBe(last(".wg__bleed", "flex"));
  expect(["1 1 auto", "auto"]).toContain(last(".wg__bleed", "flex") ?? "");
});
