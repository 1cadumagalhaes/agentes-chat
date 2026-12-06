import { expect, userEvent, within } from "storybook/test";

const page = () => within(document.body);

/** Types the address on the sign-in screen and sends it with Enter; ends on the next step's heading. */
export async function continueWith(email: string, heading?: string | RegExp) {
  const [field] = await page().findAllByRole("textbox", {}, { timeout: 5000 });
  await userEvent.type(field as HTMLElement, `${email}{Enter}`);
  if (heading) await expect(await page().findByRole("heading", { name: heading }, { timeout: 5000 })).toBeVisible();
}

/**
 * Stops `performance.now` where it is, once the story is on screen: the workspace's header sky draws its clouds at
 * that clock each time any sky on the page redraws, so two pictures in a row could differ. Date is already fixed.
 */
export function holdClock() {
  const now = performance.now();
  performance.now = () => now;
}
