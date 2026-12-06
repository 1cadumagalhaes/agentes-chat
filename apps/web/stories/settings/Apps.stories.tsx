import type { Meta, StoryObj } from "@storybook/react-vite";
import { fakeMachinesOf } from "../../test/fake-api";
import { ORG_ID } from "../app";
import { openMenu } from "../plays";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Apps",
  parameters: { covers: { route: "/org/$orgId/settings/$section" } },
} satisfies Meta;
export default meta;

/** Settings › Apps, as the workspace's owner sees it. */
export const Apps: StoryObj = { ...settingsScreen(`/org/${ORG_ID}/settings/apps`), tags: ["long-text"] };

/** The desktop app for the other systems, in a menu. */
export const OtherSystems: StoryObj = {
  ...settingsScreen(`/org/${ORG_ID}/settings/apps`, {
    prepare: (api) =>
      fakeMachinesOf.get(api)?.setRelease(
        {
          version: "1.8.0",
          url: "/api/desktop/download/1.8.0/agentes.dmg",
          sha256: "0".repeat(64),
          publishedAt: "2026-10-01T12:00:00.000Z",
        },
        ["darwin", "windows", "linux"],
      ),
    play: async () => {
      await openMenu(/^(Other systems|Download the app)$/);
    },
  }),
  parameters: {
    layout: "fullscreen",
    covers: { route: "/org/$orgId/settings/$section", files: ["components/devices/parts.tsx"] },
  },
};
