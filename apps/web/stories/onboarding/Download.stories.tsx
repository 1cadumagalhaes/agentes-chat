import type { Meta, StoryObj } from "@storybook/react-vite";
import { fakeMachinesOf } from "../../test/fake-api";
import { screen } from "../app";
import { out } from "./setup";

const meta = {
  title: "Web/Onboarding/Download page",
  parameters: { covers: { route: "/download", files: ["pages/DownloadPage.tsx", "components/install/guide.tsx"] } },
} satisfies Meta;
export default meta;

/** The public download page for a Mac, with a published build: its header keeps one line on a phone. */
export const Mac: StoryObj = screen("/download?system=mac", {
  state: out(),
  prepare: (api) =>
    fakeMachinesOf.get(api)?.setRelease({
      version: "0.6.0",
      url: "/api/desktop/download/0.6.0/agentes_0.6.0_universal.dmg",
      sha256: "",
      publishedAt: "2026-10-10T12:00:00.000Z",
      size: 98_400_000,
    }),
});
