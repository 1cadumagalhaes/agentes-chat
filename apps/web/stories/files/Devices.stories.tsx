import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { fakeDevicesOf, fakeMachinesOf, NOW } from "../../test/fake-api";
import { acmeDevices, acmeState, BUILD_PC, IMAC, IPHONE, MAC, ORG_ID, PIXEL } from "../../test/fixtures/devices";
import { screen } from "../app";
import { dialogOpen, press } from "../plays";

const meta = {
  title: "Web/Files/Devices",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      files: [
        "components/devices/DevicesSection.tsx",
        "components/devices/DevicePage.tsx",
        "components/devices/ConnectDialog.tsx",
        "components/devices/ConnectPhone.tsx",
        "components/devices/PhoneLive.tsx",
        "components/devices/WhoCanUse.tsx",
        "components/devices/flow.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const devices = `/org/${ORG_ID}/settings/devices`;
const page = () => within(document.body);

/** The people and agents of the Devices fixture: a Mac with two phones, a Windows PC, a build box, an offline iMac. */
const state = () => acmeState();

const withDevices = (path: string, play?: StoryObj["play"]) =>
  screen(path, {
    state,
    prepare: (api) => {
      const fake = fakeDevicesOf.get(api);
      fake?.set(acmeDevices(NOW));
      fakeMachinesOf.get(api)?.setRelease({
        version: "1.8.0",
        url: "/api/desktop/download/1.8.0/agentes.dmg",
        sha256: "0".repeat(64),
        publishedAt: "2026-11-01T12:00:00.000Z",
      });
    },
    play,
  });

/** Computers with their phones nested, one asking to join on top. */
export const List: StoryObj = withDevices(devices);

/** Phones only. */
export const PhonesOnly: StoryObj = withDevices(devices, async () => {
  await userEvent.click(await page().findByRole("radio", { name: /Phones/ }, { timeout: 5000 }));
});

/** A search that finds nothing. */
export const NoMatch: StoryObj = withDevices(devices, async () => {
  const search = await page().findByRole("searchbox", { name: "Search devices" }, { timeout: 5000 });
  await userEvent.type(search, "zzzz-nothing");
});

/** Nothing connected yet. */
export const Empty: StoryObj = screen(devices, {
  state,
  prepare: (api) => {
    fakeDevicesOf.get(api)?.set({ devices: [], requests: [] });
  },
});

/** A computer's row menu: Settings, Rename, Remove. */
export const RowMenu: StoryObj = withDevices(devices, async () => {
  await press("Sam's MacBook Pro actions");
  await expect(await page().findByRole("menu", {}, { timeout: 5000 })).toBeVisible();
});

/** Connect a device: a computer or a phone. */
export const ConnectMenu: StoryObj = withDevices(devices, async () => {
  await press("Connect a device");
  await page()
    .findByRole("menu", {}, { timeout: 5000 })
    .catch(() => dialogOpen());
});

/** Connect a computer. */
export const ConnectComputer: StoryObj = withDevices(devices, async () => {
  await press("Connect a device");
  const menu = await page().findByRole("menu", {}, { timeout: 5000 });
  await userEvent.click(await within(menu).findByRole("menuitem", { name: /computer/i }));
  await dialogOpen();
});

/** Connect a phone. */
export const ConnectPhone: StoryObj = withDevices(devices, async () => {
  await press("Connect a device");
  const menu = await page().findByRole("menu", {}, { timeout: 5000 });
  await userEvent.click(await within(menu).findByRole("menuitem", { name: /phone/i }));
  await dialogOpen();
});

/** A Mac's page: its specs, toolchains, who can use it and its phones. */
export const Computer: StoryObj = withDevices(`${devices}/${MAC}`);

/** A computer that is offline. */
export const ComputerOffline: StoryObj = withDevices(`${devices}/${IMAC}`);

/** A Windows computer that a person connected for the workspace, busy with a task. */
export const ComputerBusy: StoryObj = withDevices(`${devices}/${BUILD_PC}`);

/** The workspace's own computer. */
export const WorkspaceComputer: StoryObj = withDevices(`${devices}/m-workspace`);

/** The old Computers address lands on the same page. */
export const OldComputerAddress: StoryObj = withDevices(`/org/${ORG_ID}/settings/computers/${MAC}`);

/** A phone an agent is using. */
export const PhoneInUse: StoryObj = withDevices(`${devices}/phones/${PIXEL}`);

/** An iPhone that needs Developer Mode turned on. */
export const PhoneNeedsYou: StoryObj = withDevices(`${devices}/phones/${IPHONE}`);

/** The iPhone setup guide. */
export const IphoneSetup: StoryObj = withDevices(`${devices}/iphone-setup?computer=${MAC}`);

/** The Android setup guide. */
export const AndroidSetup: StoryObj = withDevices(`${devices}/android-setup?computer=${MAC}`);
