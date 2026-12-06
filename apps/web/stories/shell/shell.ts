import { expect, userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { inEnglish } from "../chat/english";

/** The seeded workspace in English, then `edit` on top. */
export const english =
  (edit: (state: FakeState) => void = () => {}) =>
  (state: FakeState) => {
    inEnglish(state);
    edit(state);
    return state;
  };

/**
 * On a narrow screen the sidebar is a drawer: opens it with the visible menu button, found by what it controls so it
 * works in every language. Does nothing where the sidebar is always shown.
 */
export async function openNav() {
  const toggle = [...document.querySelectorAll<HTMLElement>('button[aria-controls="app-nav"]')].find(
    (b) => b.getClientRects().length > 0,
  );
  if (!toggle) return;
  await userEvent.click(toggle);
  await waitFor(() => expect(document.getElementById("app-nav")?.dataset.open).toBe("true"), { timeout: 5000 });
}
