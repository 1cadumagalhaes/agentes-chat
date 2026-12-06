import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { island } from "@/lib/island";
import { ADA_ID, GENERAL_ID } from "../../test/fake-api";
import { notification } from "../../test/fakes/notifications";
import { ENG_ID, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Shell/Notices",
  parameters: {
    covers: {
      route: "/org/$orgId",
      files: [
        "routes/org.$orgId.tsx",
        "components/Standing.tsx",
        "components/ConfirmEmail.tsx",
        "components/NoticeIsland.tsx",
        "components/ReconnectPill.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

const path = `/org/${ORG_ID}/c/${ENG_ID}`;
const page = () => within(document.body);

/** The workspace is on hold for a stated reason. */
export const HoldWithReason: StoryObj = screen(path, {
  state: (s) => {
    const org = s.me?.organizations[0];
    if (org) org.standing = { state: "hold", reason: "payment check" };
    return s;
  },
});
HoldWithReason.name = "Hold with a reason";

/** On hold with no reason given. */
export const Hold: StoryObj = screen(path, {
  state: (s) => {
    const org = s.me?.organizations[0];
    if (org) org.standing = { state: "hold", reason: null };
    return s;
  },
});

/** The workspace is suspended: the whole screen says so. */
export const Suspended: StoryObj = screen(path, {
  state: (s) => {
    const org = s.me?.organizations[0];
    if (org) org.standing = { state: "suspended", reason: null };
    return s;
  },
});

/** The workspace's deletion is scheduled; its owner can restore it. */
export const DeletionPending: StoryObj = screen(path, {
  state: (s) => {
    const org = s.me?.organizations[0];
    if (org)
      org.deletion = { dueAt: new Date(Date.UTC(2026, 9, 20)).toISOString(), requestedAt: null, requestedBy: null };
    return s;
  },
});
DeletionPending.name = "Deletion pending";

/** The person's address was never confirmed: a reminder with a way to resend or change it. */
export const ConfirmEmail: StoryObj = screen(path, {
  state: (s) => {
    if (s.me) s.me.user = { ...s.me.user, emailVerified: false, emailConfirmation: "reminder" };
    return s;
  },
});
ConfirmEmail.name = "Confirm your email";

const reply = notification({
  id: "n-reply",
  kind: "agent_reply",
  actors: [{ type: "agent", id: ADA_ID }],
  source: { channelId: GENERAL_ID, messageId: "m-1" },
  latest: { text: "I'm not against it, but it is worth testing first." },
  updatedAt: "2026-10-14T13:43:00Z",
});

/** A reply arrives while the person is in the app: the closed island. */
export const IslandClosed: StoryObj = screen(path, {
  play: async () => {
    island.arrive(reply);
    await expect(await page().findByRole("button", { name: "View" }, { timeout: 5000 })).toBeVisible();
  },
});
IslandClosed.name = "Notice island closed";

/** The island opened: the notice with its quick reply. */
export const IslandOpen: StoryObj = screen(path, {
  play: async () => {
    island.arrive(reply);
    const pill = await page().findByRole("button", { name: "Show notifications" }, { timeout: 5000 });
    await userEvent.click(pill);
    await expect(await page().findByRole("button", { name: "Reply" }, { timeout: 5000 })).toBeVisible();
  },
});
IslandOpen.name = "Notice island open";

/** Several notices stacked, one of them long. */
export const IslandStacked: StoryObj = {
  ...screen(path, {
    play: async () => {
      island.arrive(reply);
      island.arrive(
        notification({
          id: "n-long",
          kind: "agent_reply",
          actors: [{ type: "agent", id: ADA_ID }],
          source: { channelId: ENG_ID, messageId: "m-2" },
          latest: { text: "A very long answer ".repeat(30) },
          updatedAt: "2026-10-14T13:44:00Z",
        }),
      );
      const pill = await page().findByRole("button", { name: "Show notifications" }, { timeout: 5000 });
      await userEvent.click(pill);
      await expect((await page().findAllByRole("button", { name: "Reply" }, { timeout: 5000 })).length).toBeGreaterThan(
        0,
      );
    },
  }),
  tags: ["long-text"],
};
IslandStacked.name = "Notice island stacked";
