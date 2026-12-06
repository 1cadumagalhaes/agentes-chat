import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { seedState, withRightHand } from "../../test/fake-api";
import { ORG_ID, screen } from "../app";
import { unseeWelcome, withoutAi } from "./setup";

const meta = {
  title: "Web/Onboarding/Welcome tour",
  parameters: {
    covers: {
      route: "/org/$orgId",
      files: [
        "components/arrival/WelcomeWizard.tsx",
        "components/arrival/Arrival.tsx",
        "components/arrival/WelcomeArt.tsx",
        "components/arrival/ConnectChoices.tsx",
        "components/arrival/ConnectHave.tsx",
        "components/arrival/FeedbackDialog.tsx",
        "components/arrival/TeamScene.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const path = `/org/${ORG_ID}?arrival=1`;
const page = () => within(document.body);
const state = () => unseeWelcome(withoutAi(withRightHand(seedState(), { setup: { role: null, done: [] } })));

/** Shows the wizard at its `n`th step (1 is the hello). */
const at = (n: number): StoryObj =>
  screen(path, {
    state,
    play: async () => {
      const wizard = await page().findByRole("dialog", {}, { timeout: 5000 });
      for (let i = 1; i < n; i++) await userEvent.click(within(wizard).getByRole("button", { name: /^Next/ }));
      await expect(wizard).toBeVisible();
    },
  });

export const Hello: StoryObj = at(1);
export const Computer: StoryObj = at(2);
export const Channels: StoryObj = at(3);
export const Wiki: StoryObj = at(4);
export const Memory: StoryObj = at(5);
export const Routines: StoryObj = at(6);
export const ReadyWithSetupRows: StoryObj = at(7);

/** Everything done: the wizard alone, no Connect after it. */
export const BetaOnly: StoryObj = screen(`/org/${ORG_ID}?arrival=beta`, { state });

export const ConnectAnAiAfterTheTour: StoryObj = screen(path, {
  state,
  play: async () => {
    const wizard = await page().findByRole("dialog", {}, { timeout: 5000 });
    for (let i = 1; i < 7; i++) await userEvent.click(within(wizard).getByRole("button", { name: /^Next/ }));
    await userEvent.click(within(wizard).getByRole("button", { name: /^Get started/ }));
    await expect(await page().findByRole("dialog", {}, { timeout: 5000 })).toBeVisible();
  },
});

/** A member who does not own the workspace: the same steps, no setup rows on the last. */
export const ReadyAsMember: StoryObj = screen(path, {
  state: () => {
    const s = state();
    if (s.me?.organizations[0]) s.me.organizations[0].role = "member";
    return s;
  },
  play: async () => {
    const wizard = await page().findByRole("dialog", {}, { timeout: 5000 });
    for (let i = 1; i < 7; i++) await userEvent.click(within(wizard).getByRole("button", { name: /^Next/ }));
    await expect(wizard).toBeVisible();
  },
});

/** A personal workspace: its own words. */
export const HelloPersonal: StoryObj = screen(path, {
  state: () => {
    const s = state();
    if (s.me?.organizations[0]) s.me.organizations[0].mode = "personal";
    return s;
  },
});
