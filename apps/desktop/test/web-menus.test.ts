import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { keepsSystemMenu, quietWebMenus } from "../src/ui/web-menus";

afterEach(() => {
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
});

const rightClick = (target: Element) => {
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  target.dispatchEvent(e);
  return e.defaultPrevented;
};

describe("a right click in the app's own screens", () => {
  test("opens no web view menu on the screen, a button or a picture", () => {
    document.body.innerHTML = `<main><p>Folders</p><button type="button">Add</button><img alt="" /></main>`;
    const stop = quietWebMenus();
    try {
      for (const selector of ["main", "p", "button", "img"]) {
        const el = document.querySelector(selector);
        if (!el) throw new Error(selector);
        expect({ selector, quiet: rightClick(el) }).toEqual({ selector, quiet: true });
      }
    } finally {
      stop();
    }
    // Stopped: the web view's menu again (a window that goes away leaves nothing behind).
    expect(rightClick(document.querySelector("main") as Element)).toBe(false);
  });

  test("keeps the system's menu in a field and over selected text", () => {
    document.body.innerHTML = `<input value="~/Projects" /><textarea></textarea><div contenteditable="true">x</div>
      <p id="said">A folder an agent asked for</p><p id="other">Elsewhere</p>`;
    for (const selector of ["input", "textarea", "[contenteditable]"]) {
      expect({ selector, kept: keepsSystemMenu(document.querySelector(selector)) }).toEqual({ selector, kept: true });
    }
    const said = document.getElementById("said") as HTMLElement;
    const other = document.getElementById("other") as HTMLElement;
    expect(keepsSystemMenu(said)).toBe(false);
    const range = document.createRange();
    range.selectNodeContents(said);
    window.getSelection()?.addRange(range);
    expect(keepsSystemMenu(said)).toBe(true);
    // Text selected elsewhere doesn't make every right click the system's.
    expect(keepsSystemMenu(other)).toBe(false);
    expect(keepsSystemMenu(null)).toBe(false);
  });
});
