import { expect, userEvent, within } from "storybook/test";

const page = () => within(document.body);

/** Types the address on the sign-in screen and presses Continue; ends on the next step's heading. */
export async function continueWith(email: string, heading?: string | RegExp) {
  const field = await page().findByLabelText("Email", {}, { timeout: 5000 });
  await userEvent.type(field, email);
  await userEvent.click(page().getByRole("button", { name: "Continue" }));
  if (heading) await expect(await page().findByRole("heading", { name: heading }, { timeout: 5000 })).toBeVisible();
}
