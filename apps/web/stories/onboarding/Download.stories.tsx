import type { ApiClient } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fakeMachinesOf } from "../../test/fake-api";
import { screen } from "../app";
import { out } from "./setup";

const meta = {
  title: "Web/Onboarding/Download page",
  parameters: { covers: { route: "/download", files: ["pages/DownloadPage.tsx", "components/install/guide.tsx"] } },
} satisfies Meta;
export default meta;

const state = out();
/** A published build whose download is `file`, as the server answers for one system. */
const published = (file: string) => (api: ApiClient) =>
  fakeMachinesOf.get(api)?.setRelease({
    version: "0.6.0",
    url: `/api/desktop/download/0.6.0/${file}`,
    sha256: "",
    publishedAt: "2026-10-10T12:00:00.000Z",
    size: 98_400_000,
  });

export const Mac: StoryObj = screen("/download?system=mac", {
  state,
  prepare: published("agentes_0.6.0_universal.dmg"),
});
export const Windows: StoryObj = screen("/download?system=windows", {
  state,
  prepare: published("agentes_0.6.0_x64-setup.exe"),
});
export const WindowsArm: StoryObj = screen("/download?system=windows&arch=arm64", {
  state,
  prepare: published("agentes_0.6.0_arm64-setup.exe"),
});
export const Linux: StoryObj = screen("/download?system=linux", {
  state,
  prepare: published("agentes_0.6.0_amd64.deb"),
});

/** No build published yet for the system. */
export const NoBuildYet: StoryObj = screen("/download?system=mac", { state });
