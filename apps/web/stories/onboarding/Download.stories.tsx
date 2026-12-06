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
/** A published build for every system. */
const published = (api: ApiClient) =>
  fakeMachinesOf.get(api)?.setRelease({
    version: "0.6.0",
    url: "/api/desktop/download/0.6.0/agentes_0.6.0_aarch64.dmg",
    sha256: "",
    publishedAt: "2026-10-10T12:00:00.000Z",
    size: 98_400_000,
  });

export const Mac: StoryObj = screen("/download?system=mac", { state, prepare: published });
export const Windows: StoryObj = screen("/download?system=windows", { state, prepare: published });
export const WindowsArm: StoryObj = screen("/download?system=windows&arch=arm64", { state, prepare: published });
export const Linux: StoryObj = screen("/download?system=linux", { state, prepare: published });

/** No build published yet for the system. */
export const NoBuildYet: StoryObj = screen("/download?system=mac", { state });
