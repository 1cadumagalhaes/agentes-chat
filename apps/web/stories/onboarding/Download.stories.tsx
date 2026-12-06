import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { screen } from "../app";
import { out } from "./setup";

const meta = {
  title: "Web/Onboarding/Download page",
  parameters: { covers: { route: "/download", files: ["pages/DownloadPage.tsx", "components/install/guide.tsx"] } },
} satisfies Meta;
export default meta;

const state = out();

export const Mac: StoryObj = screen("/download?system=mac", { state });
export const Windows: StoryObj = screen("/download?system=windows", { state });
export const WindowsArm: StoryObj = screen("/download?system=windows&arch=arm64", { state });
export const Linux: StoryObj = screen("/download?system=linux", { state });
export const SignedIn: StoryObj = screen("/download?system=mac");

export const SwitchSystemOpen: StoryObj = screen("/download?system=mac", {
  state,
  play: async () => {
    const [other] = await within(document.body).findAllByRole("button", { name: /Windows/ }, { timeout: 5000 });
    await userEvent.click(other as HTMLElement);
    await expect(await within(document.body).findByRole("heading", { level: 1 })).toBeVisible();
  },
});
