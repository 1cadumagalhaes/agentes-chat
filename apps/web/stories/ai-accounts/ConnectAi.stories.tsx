import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { ORG_ID, screen } from "../app";
import { englishRoutines, noAi, step, withComputer } from "./shared";

const meta = {
  title: "Web/AI accounts/Connect an AI",
  parameters: {
    covers: {
      route: "/org/$orgId",
      files: [
        "components/ConnectAi.tsx",
        "components/ai/ConnectAiSteps.tsx",
        "components/ai/CliMissing.tsx",
        "components/ai/EndpointForm.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const PATH = `/org/${ORG_ID}?connect=ai`;

const connect = (play?: StoryObj["play"], computer = true): StoryObj =>
  screen(PATH, {
    state: noAi,
    prepare: (api) => {
      englishRoutines(api);
      if (computer) withComputer()(api);
    },
    play,
  });

const shown = async () => {
  const dialogs = await within(document.body).findAllByRole("dialog", {}, { timeout: 5000 });
  await expect(dialogs.at(-1)).toBeVisible();
};

/** The team's Connect an AI, first step: which AI. */
export const Choose: StoryObj = connect(shown);

/** Claude: its sign-in on the computer. */
export const Claude: StoryObj = connect(async () => {
  await step(/^Claude/);
});

/** ChatGPT: its sign-in on the computer. */
export const ChatGPT: StoryObj = connect(async () => {
  await step(/^ChatGPT/);
});

/** Another plan: the list of the other coding plans. */
export const AnotherPlan: StoryObj = connect(async () => {
  await step(/^(Another|Other) plan/);
});

/** An API key: pay as you go. */
export const ApiKey: StoryObj = connect(async () => {
  await step(/^(API key|Pay as you go)/);
});

/** Claude with no computer paired yet: the way to pair one comes first. */
export const NoComputer: StoryObj = connect(async () => {
  await step(/^Claude/);
}, false);
