import { describe, expect, test } from "bun:test";
import { cutText, visibleText } from "../src/text";

/** Text a screen hands on in the person's name (an agent's request, ADR 0275): what they could read, and no more. */

describe("text as a person sees it", () => {
  test("characters that hide or reorder text go (ADR 0117); everything else stays as written", () => {
    expect(visibleText("Pay \u202Eexe.pdf\u202C now")).toBe("Pay exe.pdf now");
    expect(visibleText("a\u2066b\u2069c")).toBe("abc");
    expect(visibleText("ok\u{E0049}\u{E0047}\u{E004E}")).toBe("ok");
    expect(visibleText("bell\u0007 nul\u0000 del\u007F c1\u0085")).toBe("bell nul del c1");
    // Line breaks and tabs, accents, quotes, joined emoji and a subdivision flag stay whole.
    const kept = "Olá, “Marta”!\n\tAção 👩‍💻 \u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
    expect(visibleText(kept)).toBe(kept);
  });

  test("a long text is cut to its limit with …, never through a character made of two units", () => {
    expect(cutText("short", 10)).toBe("short");
    expect(cutText("exactly ten", 11)).toBe("exactly ten");
    expect(cutText("one two three", 8)).toBe("one two…");
    expect(cutText("one two three", 9)).toBe("one two…");
    const emoji = `${"a".repeat(8)}😀😀`;
    const cut = cutText(emoji, 10);
    expect(cut).toBe(`${"a".repeat(8)}…`);
    expect(cut.length).toBeLessThanOrEqual(10);
    expect(cutText("abc", 0)).toBe("");
  });
});
