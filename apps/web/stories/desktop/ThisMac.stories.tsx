import type { ApiClient, Machine } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fakeDevicesOf, fakeMachinesOf, NOW } from "../../test/fake-api";
import { acmeDevices, acmeState, MAC } from "../../test/fixtures/devices";
import { ADA_ID, ENG_ID, ORG_ID, screen } from "../app";
import type { DesktopApp } from "../desktop";
import { INVITED, out } from "../onboarding/setup";
import { dialogOpen, press } from "../plays";

// The computer the desktop app runs on, as the site shows it there: "this Mac", its one-click pairing, and the way to
// This Mac's own settings wherever a choice is this computer's to make.
const meta = {
  title: "Desktop/Web app/This Mac",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      desktop: [
        "components/Machines.tsx#FoldersCard",
        "components/Machines.tsx#ToolsCard",
        "components/Machines.tsx#GrantCard",
        "components/ThisMac.tsx#OpenThisMacButton",
        "components/ThisMac.tsx#ThisMacButton",
        "components/devices/ConnectDialog.tsx#Chooser",
        "components/AgentComputer.tsx#MachineTargetView",
        "components/devices/ToolOneClick.tsx#ToolOffWayOut",
        "pages/agent/Work.tsx#BrowserSteps",
        "pages/agent/Work.tsx#ThisMacReconnect",
        "pages/agent/Work.tsx#ComputerForm",
        "pages/agent/Work.tsx#BrowserForm",
        "components/MachineOutages.tsx#OutageNotice",
        "pages/InvitePage.tsx#EmailInvitation",
      ],
    },
  },
} satisfies Meta;
export default meta;

const THIS_MAC = "machine_1";
const here = (machineId: string, connection = "online"): DesktopApp => ({
  status: { orgs: [{ orgId: ORG_ID, machineId, connection }] },
});

/** Ada works on the MacBook the app runs on, its browser switched off there. */
const adaOnThisMac =
  (machine: Partial<Machine> = {}) =>
  async (api: ApiClient) => {
    const mac = fakeMachinesOf.get(api)?.pair({
      id: THIS_MAC,
      name: "MacBook",
      os: "darwin",
      access: { folders: [], tools: { claude: true, codex: true, commands: true, browser: false } },
      ...machine,
    });
    if (mac) await api.sandbox.setTarget(ORG_ID, ADA_ID, mac.id);
  };
const agent = `/org/${ORG_ID}/agents/${ADA_ID}`;

/** The device page of this very Mac: folders and tools are granted in This Mac's settings, one click away. */
export const DevicePage: StoryObj = screen(`/org/${ORG_ID}/settings/devices/${MAC}`, {
  state: () => acmeState(),
  prepare: (api) => {
    fakeDevicesOf.get(api)?.set(acmeDevices(NOW));
    fakeMachinesOf.get(api)?.pair({ id: MAC, name: "Sam's MacBook Pro", os: "darwin", canManage: true });
  },
  desktop: here(MAC),
});
DevicePage.name = "This Mac's device page";

/** Connect a device: this Mac first, in one click. */
export const ConnectThisMac: StoryObj = screen(`/org/${ORG_ID}/settings/devices`, {
  state: () => acmeState(),
  prepare: (api) => {
    fakeDevicesOf.get(api)?.set(acmeDevices(NOW));
  },
  desktop: {},
  play: async () => {
    await press("Connect a device");
    await dialogOpen("Connect a device");
  },
});
ConnectThisMac.name = "Connect a device with this Mac first";

/** An agent on this Mac with its browser off: the switch is in This Mac's settings. */
export const AgentOnThisMac: StoryObj = screen(agent, { prepare: adaOnThisMac(), desktop: here(THIS_MAC) });
AgentOnThisMac.name = "Agent on this Mac";

/** This Mac went offline: reconnect it from here. */
export const AgentOnThisMacOffline: StoryObj = screen(agent, {
  prepare: adaOnThisMac({ online: false }),
  desktop: here(THIS_MAC, "offline"),
});
AgentOnThisMacOffline.name = "Agent on this Mac, offline";

/** Where the agent works: this Mac offered in one click. */
export const ChangeComputer: StoryObj = screen(agent, {
  desktop: {},
  play: async () => {
    await press(/Change where (he|she) works/);
    await dialogOpen();
  },
});
ChangeComputer.name = "Where the agent works, with this Mac";

/** The agent's browser on this Mac: switched on in This Mac's settings. */
export const ChangeBrowser: StoryObj = screen(agent, {
  prepare: adaOnThisMac(),
  desktop: here(THIS_MAC),
  play: async () => {
    await press("Change the browser");
    await dialogOpen();
  },
});
ChangeBrowser.name = "The agent's browser on this Mac";

/** This Mac is offline and agents wait on it: reconnect it. */
export const Outage: StoryObj = screen(`/org/${ORG_ID}/c/${ENG_ID}`, {
  prepare: async (api) => {
    await adaOnThisMac({ online: false })(api);
    fakeMachinesOf.get(api)?.setOutages({
      outages: [
        {
          machineId: THIS_MAC,
          name: "MacBook",
          platform: "darwin",
          offlineSince: "2026-10-14T13:20:00Z",
          agents: [],
          waitingRuns: 1,
        },
      ],
      targets: [],
    });
  },
  desktop: here(THIS_MAC, "offline"),
});
Outage.name = "This Mac offline with work waiting";

/** An invitation in the app's window: an address and password, the providers being the browser's. */
export const Invitation: StoryObj = screen("/invite/inv", {
  state: { ...out(undefined, { socialProviders: { google: true, github: true } }), previews: { inv: INVITED } },
  desktop: {},
});
Invitation.name = "Invitation in the app";
