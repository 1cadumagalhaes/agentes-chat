import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { cleanup, render } from "@testing-library/react";
import { AffixInput, Input, literalField } from "../src";

afterEach(() => cleanup());

const typing = (input: HTMLInputElement | null) => ({
  spellcheck: input?.getAttribute("spellcheck") ?? null,
  autocorrect: input?.getAttribute("autocorrect") ?? null,
  autocapitalize: input?.getAttribute("autocapitalize") ?? null,
});
const LITERAL = { spellcheck: "false", autocorrect: "off", autocapitalize: "off" };
const SYSTEM = { spellcheck: null, autocorrect: null, autocapitalize: null };

describe("a field typed letter for letter takes no spelling marks, corrections or capitals", () => {
  test("by what the field is for", () => {
    expect(literalField({ type: "email" })).toBe(true);
    expect(literalField({ type: "url" })).toBe(true);
    expect(literalField({ type: "password" })).toBe(true);
    expect(literalField({ inputMode: "url" })).toBe(true);
    expect(literalField({ autoComplete: "username" })).toBe(true);
    expect(literalField({ autoComplete: "section-a email" })).toBe(true);
    // Words people write: the system's spelling and corrections, as everywhere else.
    expect(literalField({})).toBe(false);
    expect(literalField({ type: "text", autoComplete: "name" })).toBe(false);
    expect(literalField({ type: "search" })).toBe(false);
  });

  test("the kit's fields say so to the system, and a field that says otherwise wins", () => {
    const { container } = render(
      <>
        <Input aria-label="E-mail" type="email" />
        <Input aria-label="Role" />
        <Input aria-label="Address" inputMode="url" spellCheck />
        <AffixInput aria-label="Handle" prefix="@" />
        <AffixInput aria-label="Search" />
      </>,
    );
    const field = (name: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
    expect(typing(field("E-mail"))).toEqual(LITERAL);
    expect(typing(field("Role"))).toEqual(SYSTEM);
    expect(typing(field("Address"))).toEqual({ ...LITERAL, spellcheck: "true" });
    // After a fixed prefix ("agentes.chat/", "@"), the rest of an address or a handle.
    expect(typing(field("Handle"))).toEqual(LITERAL);
    expect(typing(field("Search"))).toEqual(SYSTEM);
  });
});
