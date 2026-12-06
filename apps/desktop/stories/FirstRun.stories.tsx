import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { desktopWindow, quiet, routeAt, type WindowOptions } from "./window";

// The main window's first run (`src/layer/first-run`), each state on its card over the team's sky, as `?first=`
// opens it (`src/dev/first-run-start.ts`).
const meta = {
  title: "Desktop/First run",
  tags: ["fixed-size"],
  parameters: { layout: "fullscreen", covers: ["window/app", "layer/firstRun"] },
} satisfies Meta;
export default meta;

const first = (start: string, more = "", options: WindowOptions = {}) =>
  desktopWindow(`window=app&scenario=first&first=${start}${more}`, options);

export const Welcome: StoryObj = {
  ...first("welcome", "", { covers: ["first-run/welcome"] }),
  tags: ["long-text"],
};

/** On Windows: "this PC". */
export const WelcomeOnWindows: StoryObj = desktopWindow("window=app&scenario=windows&first=welcome");

/** A company's server, by its address. */
export const Company: StoryObj = first("company", "", { covers: ["first-run/company"] });

/** Installing for the team on a server. */
export const Install: StoryObj = first("install", "", { covers: ["first-run/install"] });

/** Run here: the owner's account. */
export const Owner: StoryObj = {
  ...first("owner", "", { covers: ["first-run/owner"] }),
  tags: ["long-text"],
};

/** Run here: who reaches it. */
export const Where: StoryObj = first("where", "", { covers: ["first-run/where"] });

/** Run here: how the phone and the team get here, through Tailscale. */
export const Network: StoryObj = first("net", "", { covers: ["first-run/net"] });

export const NetworkTailscaleMissing: StoryObj = first("net", "&tailscale=missing");

export const NetworkTailscaleOff: StoryObj = first("net", "&tailscale=off");

/** Run here: through an address of the person's own. */
export const Address: StoryObj = first("address", "", { covers: ["first-run/address"] });

/** Its first step takes a second and a half before the step held or failed shows. */
const stepped = { play: () => quiet(2500) };

/** Setting up, held on its second step. */
export const SettingUp: StoryObj = first("setup", "&hold=start", { ...stepped, covers: ["first-run/setup"] });

export const SetupFailed: StoryObj = first("setup", "&fail=database", stepped);

/** The phone's code, once the server here is reached. */
export const Done: StoryObj = desktopWindow(
  `window=app&scenario=here&reach=1&first=done&${routeAt({ screen: "firstRun" })}`,
  {
    covers: ["first-run/done"],
  },
);

/** agentes.chat runs here with no account left: the first run opens on Run here's form. */
export const NoOwnerLeft: StoryObj = desktopWindow("window=app&scenario=here&owner=0");

/** Another server or workspace, from a window that has one. */
export const OtherServer: StoryObj = desktopWindow(
  `window=app&scenario=selfhost&mac=ready&${routeAt({ screen: "firstRun", mode: "servers" })}`,
);

/** A connect link waiting, alone in its sheet. */
export const ConnectLink: StoryObj = desktopWindow(`window=app&scenario=link&${routeAt({ screen: "link" })}`, {
  covers: ["layer/link"],
});

/** Tailscale waits for HTTPS to be allowed on its page: "One click left". */
export const OneClickLeft: StoryObj = first("setup", "&approve=1", stepped);

/** Types `text` in the field `selector` finds and presses Return, then waits for what follows to settle. */
const typed =
  (selector: string, text: string, settleMs = 2500) =>
  async () => {
    const field = document.querySelector<HTMLInputElement>(selector);
    if (field) await userEvent.type(field, `${text}{Enter}`);
    await quiet(settleMs);
  };

/** Run here through an address of the person's own that doesn't answer: the setup ends on it. */
export const AddressUnreachable: StoryObj = first("address", "&addr=unreachable", {
  play: typed('input[type="url"]', "https://agentes.example.com"),
});

/** An address that leads to another server. */
export const AddressOtherServer: StoryObj = first("address", "&addr=other", {
  play: typed('input[type="url"]', "https://agentes.example.com"),
});

const COMPANY_FIELD = ".dk-first__address input";

/** A company's server that speaks an older app API than this app. */
export const CompanyServerTooOld: StoryObj = first("company", "", { play: typed(COMPANY_FIELD, "old.example.com") });

/** A company's server that doesn't answer. */
export const CompanyUnreachable: StoryObj = first("company", "", { play: typed(COMPANY_FIELD, "chat.example.com") });

/** Something other than agentes.chat at the address. */
export const CompanyNotAgentes: StoryObj = first("company", "", { play: typed(COMPANY_FIELD, "example.com") });

/** A server installed and waiting for its owner: this person can claim it. */
export const CompanyWaitsForOwner: StoryObj = first("company", "", {
  play: typed(COMPANY_FIELD, "noowner.tail1234.ts.net"),
});
