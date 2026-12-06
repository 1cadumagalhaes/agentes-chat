import type { Decorator } from "@storybook/react-vite";

const frame = () => new Promise((ok) => requestAnimationFrame(ok));

/**
 * Waits until the conversation's list stops moving: rows off screen are laid out at an estimated height until drawn
 * (`content-visibility: auto`), so a long list keeps adjusting its scroll for a few frames after the data settled.
 */
export async function listStill() {
  const list = document.querySelector<HTMLElement>(".channel__messages");
  if (!list) return;
  const where = () => `${list.scrollTop}:${list.scrollHeight}`;
  let last = where();
  let still = 0;
  for (let i = 0; i < 300 && still < 30; i++) {
    await frame();
    const now = where();
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

/**
 * Every row of the conversation laid out at its real height. A row off screen otherwise keeps a 56px estimate until
 * it is drawn, and a capture taller than the window draws some of them between two pictures: the list's scroll moves
 * and the two never match. What is on screen looks the same either way.
 */
export const rowsDrawn: Decorator = (Story) => (
  <>
    <style>{".channel__messages .ac-msg { content-visibility: visible; }"}</style>
    <Story />
  </>
);
