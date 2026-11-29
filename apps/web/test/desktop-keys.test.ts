import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { onTitleBar } from "@/lib/context-menu";
import { desktopKeys, fontsIn, isBrowserKey, type KeyPress, menuKeyAction } from "@/lib/desktop";
import { listEnd } from "@/lib/keys";

/**
 * The desktop app's keys and right clicks as a native app's: the Mac's menu bar choices with Ctrl on Windows and
 * Linux (which have no menu bar), none of the web view's browser keys, the ends of a conversation, and no menu on the
 * title bar.
 */

const win = () => window as unknown as { __agentesDesktop?: unknown; __agentesMenu?: (action: string) => void };
afterEach(() => {
  delete win().__agentesDesktop;
  delete win().__agentesMenu;
  document.body.replaceChildren();
});

const key = (init: Partial<KeyPress>): KeyPress => ({
  key: "",
  code: "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...init,
});
const ctrl = (k: string, code = `Key${k.toUpperCase()}`, more: Partial<KeyPress> = {}) =>
  key({ key: k, code, ctrlKey: true, ...more });

describe("the menu bar's keys where there is no menu bar", () => {
  test("Ctrl for ⌘ on Windows and Linux, Alt+arrows for Back and Forward", () => {
    for (const platform of ["windows", "linux"] as const) {
      expect(menuKeyAction(ctrl("n"), platform)).toBe("newMessage");
      expect(menuKeyAction(ctrl("N", "KeyN", { shiftKey: true }), platform)).toBe("newChannel");
      expect(menuKeyAction(ctrl("f"), platform)).toBe("find");
      expect(menuKeyAction(ctrl("\\", "Backslash"), platform)).toBe("toggleSidebar");
      expect(menuKeyAction(ctrl("1", "Digit1"), platform)).toBe("goHome");
      expect(menuKeyAction(ctrl("5", "Digit5"), platform)).toBe("goDrive");
      expect(menuKeyAction(ctrl("<", "Comma", { shiftKey: true }), platform)).toBe("orgSettings");
      expect(menuKeyAction(key({ key: "ArrowLeft", altKey: true }), platform)).toBe("back");
      expect(menuKeyAction(key({ key: "ArrowRight", altKey: true }), platform)).toBe("forward");
    }
  });

  test("a layout without Latin letters still finds Ctrl+F by the key's place", () => {
    expect(menuKeyAction(ctrl("а", "KeyF"), "windows")).toBe("find");
  });

  test("never AltGr's characters, the site's own Ctrl+K, nor a Mac (its menu bar has them)", () => {
    // AltGr is Ctrl+Alt on Windows: it types characters.
    expect(menuKeyAction(ctrl("1", "Digit1", { altKey: true }), "windows")).toBeNull();
    expect(menuKeyAction(ctrl("k"), "windows")).toBeNull();
    expect(menuKeyAction(ctrl("6", "Digit6"), "windows")).toBeNull();
    expect(menuKeyAction(key({ key: "n", code: "KeyN", metaKey: true }), "mac")).toBeNull();
    expect(menuKeyAction(ctrl("f"), null)).toBeNull();
  });

  test("Windows' web view keys that open a browser's bars or dialogs", () => {
    expect(isBrowserKey(key({ key: "F3" }), "windows")).toBe(true);
    expect(isBrowserKey(ctrl("g"), "windows")).toBe(true);
    expect(isBrowserKey(ctrl("G", "KeyG", { shiftKey: true }), "windows")).toBe(true);
    expect(isBrowserKey(ctrl("s"), "windows")).toBe(true);
    expect(isBrowserKey(ctrl("f"), "windows")).toBe(true);
    // A desktop app reloads, prints and zooms too.
    expect(isBrowserKey(ctrl("r"), "windows")).toBe(false);
    expect(isBrowserKey(ctrl("p"), "windows")).toBe(false);
    expect(isBrowserKey(ctrl("c"), "windows")).toBe(false);
    // Linux's web view has no such bars.
    expect(isBrowserKey(ctrl("g"), "linux")).toBe(false);
  });

  test("in the app on Windows: a choice goes to the workspace, a browser key does nothing, the rest stays", () => {
    win().__agentesDesktop = { version: "0.9.0", platform: "windows" };
    const chosen: string[] = [];
    win().__agentesMenu = (action) => void chosen.push(action);
    const stop = desktopKeys();
    const press = (init: KeyboardEventInit) => {
      const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      document.body.dispatchEvent(e);
      return e.defaultPrevented;
    };
    try {
      expect(press({ key: "n", code: "KeyN", ctrlKey: true })).toBe(true);
      expect(press({ key: "2", code: "Digit2", ctrlKey: true })).toBe(true);
      // Held down: one choice, the browser still gets nothing.
      expect(press({ key: "n", code: "KeyN", ctrlKey: true, repeat: true })).toBe(true);
      expect(chosen).toEqual(["newMessage", "goWaiting"]);
      expect(press({ key: "s", code: "KeyS", ctrlKey: true })).toBe(true);
      expect(press({ key: "c", code: "KeyC", ctrlKey: true })).toBe(false);
      // Outside the workspace (no handler): Ctrl+F still opens no browser find bar.
      delete win().__agentesMenu;
      expect(press({ key: "f", code: "KeyF", ctrlKey: true })).toBe(true);
      expect(chosen).toEqual(["newMessage", "goWaiting"]);
    } finally {
      stop();
    }
  });

  test("a key a page took first stays the page's", () => {
    win().__agentesDesktop = { version: "0.9.0", platform: "linux" };
    const chosen: string[] = [];
    win().__agentesMenu = (action) => void chosen.push(action);
    const stop = desktopKeys();
    const editor = document.createElement("div");
    document.body.append(editor);
    editor.addEventListener("keydown", (e) => e.preventDefault());
    try {
      const init = { key: "f", code: "KeyF", ctrlKey: true, bubbles: true, cancelable: true };
      editor.dispatchEvent(new KeyboardEvent("keydown", init));
      expect(chosen).toEqual([]);
    } finally {
      stop();
    }
  });

  test("on a Mac the menu bar has the keys: nothing is installed", () => {
    win().__agentesDesktop = { version: "0.9.0", platform: "mac" };
    const chosen: string[] = [];
    win().__agentesMenu = (action) => void chosen.push(action);
    const stop = desktopKeys();
    const e = new KeyboardEvent("keydown", { key: "f", code: "KeyF", ctrlKey: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(e);
    stop();
    expect(e.defaultPrevented).toBe(false);
    expect(chosen).toEqual([]);
  });
});

describe("a conversation's ends", () => {
  test("⌘↑ and ⌘↓ on Apple, Ctrl+Home and Ctrl+End elsewhere", () => {
    expect(listEnd(key({ key: "ArrowUp", metaKey: true }), true)).toBe("top");
    expect(listEnd(key({ key: "ArrowDown", metaKey: true }), true)).toBe("end");
    expect(listEnd(key({ key: "Home", ctrlKey: true }), false)).toBe("top");
    expect(listEnd(key({ key: "End", ctrlKey: true }), false)).toBe("end");
    // Selecting to an end (Shift), a word's move (Alt) and the other system's keys are no jump.
    expect(listEnd(key({ key: "ArrowDown", metaKey: true, shiftKey: true }), true)).toBeNull();
    expect(listEnd(key({ key: "ArrowDown", ctrlKey: true }), true)).toBeNull();
    expect(listEnd(key({ key: "End", metaKey: true }), false)).toBeNull();
    expect(listEnd(key({ key: "ArrowDown" }), true)).toBeNull();
  });
});

describe("a right click on the title bar", () => {
  test("opens nothing on the bar itself, and a button on it is a button", () => {
    document.body.innerHTML = `<header class="titlebar" data-tauri-drag-region="deep"><nav><button>Back</button></nav>
      <span id="empty"></span></header><div data-tauri-drag-region="false"><p id="off">x</p></div><p id="page">y</p>`;
    expect(onTitleBar(document.querySelector(".titlebar"))).toBe(true);
    expect(onTitleBar(document.getElementById("empty"))).toBe(true);
    expect(onTitleBar(document.querySelector("nav"))).toBe(true);
    expect(onTitleBar(document.querySelector("button"))).toBe(false);
    expect(onTitleBar(document.getElementById("off"))).toBe(false);
    expect(onTitleBar(document.getElementById("page"))).toBe(false);
    expect(onTitleBar(null)).toBe(false);
  });
});

describe("the cover lifts once the first screen's fonts are in", () => {
  test("at once when they are, and never later than its wait", async () => {
    const before = (document as { fonts?: unknown }).fonts;
    const fonts = (status: string, ready: Promise<unknown>) =>
      Object.defineProperty(document, "fonts", { configurable: true, value: { status, ready } });
    try {
      fonts("loaded", new Promise(() => {}));
      const start = performance.now();
      await fontsIn(400);
      expect(performance.now() - start).toBeLessThan(100);
      // A face that never comes: the system's, after the wait.
      fonts("loading", new Promise(() => {}));
      const waited = performance.now();
      await fontsIn(60);
      expect(performance.now() - waited).toBeGreaterThanOrEqual(50);
      fonts("loading", Promise.resolve());
      const soon = performance.now();
      await fontsIn(5000);
      expect(performance.now() - soon).toBeLessThan(100);
    } finally {
      Object.defineProperty(document, "fonts", { configurable: true, value: before });
    }
  });
});
