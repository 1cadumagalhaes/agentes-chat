import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { screen } from "../app";
import { HAS_PASSWORD, out } from "../onboarding/setup";

// Sign-in in the desktop app's window: no title bar there, an empty strip on top drags the window instead, and a
// provider's sign-in goes through the browser.
const meta = {
  title: "Desktop/Web app/Sign in",
  parameters: {
    covers: {
      route: "/login",
      desktop: [
        "pages/AuthPage.tsx#AuthPage",
        "routes/__root.tsx#Root",
        "css/.titlebar-strip",
        "css/html:is([data-fullscreen], [data-desktop=windows], [data-desktop=linux]) .titlebar-strip",
        "css/html[data-desktop] .auth__logo",
      ],
    },
  },
} satisfies Meta;
export default meta;

const BOTH = { socialProviders: { google: true, github: true } };
const page = () => within(document.body);

/** The logo clears a Mac's window buttons; Google and GitHub sign in through the browser. */
export const SignIn: StoryObj = screen("/login", { state: out(HAS_PASSWORD, BOTH), desktop: {} });
SignIn.name = "Sign in on a Mac";

/** Windows keeps its own title bar above the page: no strip to drag by. */
export const SignInWindows: StoryObj = screen("/login", {
  state: out(HAS_PASSWORD, BOTH),
  desktop: { platform: "windows" },
});
SignInWindows.name = "Sign in on Windows";

/** The server the app runs on this Mac: its owner signs in with the app, and no provider is offered. */
export const ServerHere: StoryObj = screen("/login", {
  state: out(HAS_PASSWORD, BOTH),
  desktop: { status: { local: true } },
  play: async () => {
    await expect(await page().findByRole("button", { name: /Continue on this Mac/ }, { timeout: 5000 })).toBeVisible();
  },
});
ServerHere.name = "Sign in on the server this Mac runs";
