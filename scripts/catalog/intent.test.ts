import { describe, expect, test } from "bun:test";
import { matches, parseIntent } from "./intent";

describe("intent", () => {
  test.each([
    ["no line", "Fixes the menu.", null],
    ["empty body", null, null],
    ["none", "Fixes it.\n\nPictures: none\n", []],
    ["None, any case", "pictures: None", []],
    ["one pattern", "Pictures: Kit/Inputs/Button/*", ["Kit/Inputs/Button/*"]],
    [
      "several, spaced",
      "Pictures:  Kit/Inputs/*, web-chat-thread--empty ,\r\n",
      ["Kit/Inputs/*", "web-chat-thread--empty"],
    ],
    ["the first line wins", "Pictures: a\nPictures: b", ["a"]],
    ["a template's example in a comment", "<!-- Pictures: Kit/Inputs/Button/* -->\nFixes it.", null],
    ["a line after a comment", "<!-- example -->\nPictures: a", ["a"]],
    ["inside an unclosed comment", "Fixes it.\n<!--\nPictures: a", null],
    ["not at a line's start", "See the Pictures: section", null],
  ])("%s", (_, body, want) => {
    expect(parseIntent(body)).toEqual(want);
  });

  const button = { id: "kit-inputs-button--long-label", title: "Kit/Inputs/Button", name: "Long label" };
  test.each([
    [["Kit/Inputs/Button/*"], true],
    [["Kit/Inputs/Button"], true],
    [["Kit/Inputs/Button/Long label"], true],
    [["Kit/**"], true],
    [["kit-inputs-button--*"], true],
    [["Kit/Inputs/*"], true],
    [["Kit/*"], false],
    [["Kit/Inputs/Menu/*", "Web/**"], false],
    [[], false],
  ])("%p matches the button's long label: %p", (patterns, want) => {
    expect(matches(patterns, button)).toBe(want);
  });
});
