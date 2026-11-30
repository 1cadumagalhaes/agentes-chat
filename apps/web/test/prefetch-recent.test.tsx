import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import {
  type ApiClient,
  ApiProvider,
  type Channel,
  keys,
  RECENT_PREFETCH,
  usePrefetchRecent,
} from "@agenteschat/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";

afterEach(() => cleanup());

const ORG = "o1";
/** Past the idle wait the recent conversations are read in (a turn of 300 ms where the page has no idle callback). */
const idleOver = () => act(() => new Promise((r) => setTimeout(r, 400)));

/** A workspace with two recent conversations, and an API that notes which conversations' messages are read. */
function workspace() {
  const qc = new QueryClient();
  const read: string[] = [];
  const api = {
    chat: {
      messages: async (_orgId: string, channelId: string) => {
        read.push(channelId);
        return [];
      },
    },
  } as unknown as ApiClient;
  const channel = (id: string, at: string) =>
    ({ id, isMember: true, lastMessage: { id: `m-${id}`, createdAt: at } }) as unknown as Channel;
  qc.setQueryData(keys.channels(ORG), [
    channel("c1", "2026-11-29T10:00:00.000Z"),
    channel("c2", "2026-11-29T09:00:00.000Z"),
  ]);
  qc.setQueryData(keys.dms(ORG), []);
  let opened = () => {};
  const firstScreen = new Promise<void>((resolve) => {
    opened = resolve;
  });
  function Shell() {
    usePrefetchRecent(ORG, RECENT_PREFETCH, { after: firstScreen });
    return null;
  }
  const view = render(
    <QueryClientProvider client={qc}>
      <ApiProvider client={api}>
        <Shell />
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { read, opened: () => opened(), view };
}

test("the recent conversations are read only once the page's first screen is there, never ahead of it", async () => {
  const { read, opened } = workspace();
  await idleOver();
  expect(read).toEqual([]);
  opened();
  await idleOver();
  expect(read.sort()).toEqual(["c1", "c2"]);
});

test("a screen gone before the first screen came reads nothing", async () => {
  const { read, opened, view } = workspace();
  view.unmount();
  opened();
  await idleOver();
  expect(read).toEqual([]);
});
