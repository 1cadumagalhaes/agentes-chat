import type { Meta, StoryObj } from "@storybook/react-vite";
import { LODI_ID, seedDm, withRightHand } from "../../test/fake-api";
import { ADA_ID, ATLAS_ID, ORG_ID, screen } from "../app";
import { inEnglish, planningInEnglish } from "./english";

const meta = {
  title: "Web/Chat/Direct messages",
  parameters: {
    covers: {
      route: "/org/$orgId/dm/agent/$agentId",
      files: ["pages/DmPage.tsx", "components/FirstRun.tsx"],
    },
  },
} satisfies Meta;
export default meta;

/** A direct message with an agent that has said something. */
export const WithAgent: StoryObj = screen(`/org/${ORG_ID}/dm/agent/${ATLAS_ID}`, {
  state: (s) => {
    seedDm(
      inEnglish(s),
      { type: "agent", id: ATLAS_ID },
      { ago: 12, body: "The nightly backup finished without errors." },
    );
    return s;
  },
  prepare: planningInEnglish,
});

/** A direct message nobody has written in yet. */
export const WithAgentEmpty: StoryObj = screen(`/org/${ORG_ID}/dm/agent/${ADA_ID}`, {
  state: inEnglish,
  prepare: planningInEnglish,
});

/** The workspace's right hand, first time: the first-run card. */
export const RightHandFirstRun: StoryObj = screen(`/org/${ORG_ID}/dm/agent/${LODI_ID}`, {
  state: (s) => withRightHand(inEnglish(s)),
  prepare: planningInEnglish,
});

export const RightHandWithHistory: StoryObj = screen(`/org/${ORG_ID}/dm/agent/${LODI_ID}`, {
  state: (s) => {
    withRightHand(inEnglish(s));
    seedDm(s, { type: "agent", id: LODI_ID }, { ago: 3, body: "Good morning. Two approvals are waiting for you." });
    return s;
  },
  prepare: planningInEnglish,
});

export const WithPerson: StoryObj = {
  ...screen(`/org/${ORG_ID}/dm/person/u-joao`, {
    state: (s) => {
      seedDm(
        inEnglish(s),
        { type: "person", id: "u-joao" },
        { ago: 8, body: "Can you review the rollout plan before lunch?" },
      );
      return s;
    },
  }),
  parameters: { layout: "fullscreen", covers: { route: "/org/$orgId/dm/person/$userId", files: ["pages/DmPage.tsx"] } },
};

export const WithPersonEmpty: StoryObj = screen(`/org/${ORG_ID}/dm/person/u-joao`, { state: inEnglish });
