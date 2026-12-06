import { seededRandom } from "@agenteschat/ui";
import type { StoryContext, StoryObj } from "@storybook/react-vite";
import page from "../cover.html?raw";
import { freshStorage, holdStill, offline, pickedLocale, putAddress, quiet, type WindowOptions } from "./window";

/** The cover's page as the app loads it (`cover.html`): its script finds its parts there. */
const markup = /<main[\s\S]*<\/main>/.exec(page)?.[0] ?? "";

/** The cover's script runs once a page: a second cover story in the same page starts it again from a fresh one. */
let started = false;

function prepare(address: string, net: "down" | "notFound", globals: StoryContext["globals"]) {
  freshStorage();
  pickedLocale(globals);
  offline(net === "down" ? "reject" : "notFound");
  // Its agent and sky are drawn from the same random numbers on every run.
  Math.random = seededRandom(address);
  // On a Mac unless the address names another system (the cover reads it from the browser's user agent).
  putAddress(address.includes("platform=") ? address : `${address}&platform=mac`);
  return {};
}

/** Until the cover says something: a line, a title in place of the wordmark, or a button. */
async function spoken(timeoutMs = 15_000) {
  const said = () =>
    !!document.querySelector(".cover__line")?.textContent ||
    !document.querySelector(".cover__title .cover__word") ||
    !!document.querySelector(".cover__acts button");
  const until = performance.now() + timeoutMs;
  while (!said() && performance.now() < until) await new Promise((ok) => requestAnimationFrame(ok));
}

/**
 * A story of the main window's cover (`cover.html`, `src/cover/main.ts`), its script answered by the fake app
 * (`src/dev/fake-cover.ts`, whose address picks the server and its state). `net`: whether a server answers at all
 * (`down`, the default) or answers 404 to everything (`notFound`). `play` acts once the cover said something.
 */
export function cover(address: string, options: WindowOptions & { net?: "down" | "notFound" } = {}): StoryObj {
  return {
    parameters: { layout: "fullscreen", covers: options.covers },
    loaders: [async ({ globals }) => prepare(address, options.net ?? "down", globals)],
    render: () => (
      <div
        data-whole-window=""
        ref={(el) => {
          if (el && !el.firstChild) el.innerHTML = markup;
        }}
      />
    ),
    play: async (context) => {
      if (started) {
        location.reload();
        return new Promise(() => {});
      }
      started = true;
      await import("../src/dev/fake-cover");
      // Its agent, drawn once with reduced motion, takes its pose from its first frame's time: the same on every run.
      // Only that frame: the sky's frames need the real time.
      const real = window.requestAnimationFrame;
      window.requestAnimationFrame = (draw) => real.call(window, () => draw(1000));
      await import("../src/cover/main");
      window.requestAnimationFrame = real;
      await spoken();
      await options.play?.(context);
      await quiet();
      // Its sky fills in its first seconds from when it showed: stopped later than that, it is full on every run.
      await holdStill(performance.now());
    },
  };
}
