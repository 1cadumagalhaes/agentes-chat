import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test("Threads: one picked, Selecionar todas picks every listed thread, and Fechar closes them all", async () => {
  const api = createFakeApi(seedState());
  const base = { channelId: ENG_ID, firstMessageId: "m1", lastMessageId: "m1" };
  const titles = ["Deploy da sexta", "Relatório de vendas", "Bug no login"];
  for (const title of titles) await api.threads.create(ORG_ID, { ...base, title });
  await renderApp(`/org/${ORG_ID}/threads`, { api });
  await settle(6);

  await act(async () => fireEvent.click(screen().getByRole("checkbox", { name: "Selecionar Deploy da sexta" })));
  const bar = screen().getByRole("toolbar", { name: "Threads selecionadas" });
  expect(within(bar).getByText("1 selecionada")).toBeTruthy();
  await act(async () => fireEvent.click(within(bar).getByRole("button", { name: /Selecionar todas as 3/ })));
  expect(within(bar).getByText("3 selecionadas")).toBeTruthy();
  // All picked: nothing left to add.
  expect(within(bar).queryByRole("button", { name: /Selecionar todas/ })).toBeNull();

  await act(async () => fireEvent.click(within(bar).getByRole("button", { name: /^Fechar/ })));
  await settle(4);
  const listed = (await api.threads.list(ORG_ID, { tab: "all" })).threads.filter((x) => titles.includes(x.title ?? ""));
  expect(listed.map((x) => x.state)).toEqual(["closed", "closed", "closed"]);
});
