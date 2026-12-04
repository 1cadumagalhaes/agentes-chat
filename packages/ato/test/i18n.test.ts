import { describe, expect, test } from "bun:test";
import { translate } from "../src/i18n";

/** A package's texts (ADR 0275 §4): the plural form by the language's rules, and `_zero` for 0 wherever written. */
describe("translate", () => {
  const tr = {
    defaultLocale: "en",
    locales: {
      en: { deals_one: "{count} deal", deals_other: "{count} deals", deals_zero: "No deals" },
      "pt-BR": { deals_one: "{count} negócio", deals_other: "{count} negócios" },
    },
  };

  test("a count of 0 takes the zero form where the language has one written, else the language's own rule", () => {
    expect(translate(tr, ["en"], "deals", { count: 0 })).toBe("No deals");
    expect(translate(tr, ["en"], "deals", { count: 1 })).toBe("1 deal");
    expect(translate(tr, ["en"], "deals", { count: 2 })).toBe("2 deals");
    // Portuguese reads 0 as "one" and has no zero form here: its own rule, not English's zero.
    expect(translate(tr, ["pt-BR", "en"], "deals", { count: 0 })).toBe("0 negócio");
    expect(translate(tr, ["pt-BR", "en"], "deals", { count: 1500 })).toBe("1.500 negócios");
  });
});
