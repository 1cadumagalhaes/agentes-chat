import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { approvalTitle } from "@agenteschat/client/lib/approval-words";
import { APPROVAL_STATES, messageOf, statesIn } from "../../src/features/preview/approval-states";
import { translator } from "./fixtures";

const app = (path: string) => readFileSync(join(import.meta.dir, "../../app", path), "utf8");

describe("the approval card's preview (preview/kit/approval)", () => {
  test("seven states in the order asked: three waiting, approved, refused, canceled, a long one waiting", () => {
    expect(APPROVAL_STATES.map((s) => [s.name, s.approval.status])).toEqual([
      ["1-waiting-own-tool", "pending"],
      ["2-waiting-connector", "pending"],
      ["3-waiting-bare-title", "pending"],
      ["4-approved", "approved"],
      ["5-refused", "refused"],
      ["6-cancelled", "canceled"],
      ["7-long", "pending"],
    ]);
    // Each its own message, with no words: the card is the whole message, as an agent's request comes.
    for (const { approval } of APPROVAL_STATES) {
      const m = messageOf(approval);
      expect({ id: approval.id, body: m.body, meta: m.meta, author: m.author.type }).toEqual({
        id: approval.id,
        body: "",
        meta: { approvalId: approval.id },
        author: "agent",
      });
      expect(approval.messageId).toBe(m.id);
    }
    // The decided ones were decided an hour after they were asked, as the screenshot's card.
    for (const { approval } of APPROVAL_STATES.filter((s) => s.approval.status !== "pending"))
      expect(new Date(approval.decidedAt ?? "").getTime() - new Date(approval.createdAt).getTime()).toBe(3600_000);
  });

  test("the requests are the real kinds: the app's own tool, a connector's change, the agent's own request", async () => {
    const pt = await translator("pt-BR");
    const [own, connector, asked] = APPROVAL_STATES.map((s) => s.approval);
    expect(own?.connector ?? null).toBeNull();
    expect(approvalTitle(pt, own ?? ({} as never))).toBe("Rodar código python");
    expect(connector?.connector).toBe("github");
    expect(approvalTitle(pt, connector ?? ({} as never))).toBe("Atualizar a descrição do PR #128");
    // `request_approval` (ADR 0126): the agent's summary is the server's title, its details what it will do.
    expect(asked?.tool).toBe("request_approval");
    expect(asked?.params).toEqual({ summary: asked?.title, details: asked?.detail });
  });

  test("?s= draws a range of them, numbered from 1; anything else draws all", () => {
    const names = (s?: string) => statesIn(s).map((x) => x.name.split("-")[0]);
    expect(names("1-3")).toEqual(["1", "2", "3"]);
    expect(names("4-7")).toEqual(["4", "5", "6", "7"]);
    expect(names("6")).toEqual(["6"]);
    expect(names("5-12")).toEqual(["5", "6", "7"]);
    for (const all of [undefined, "", "x", "9", "3-1"]) expect(names(all)).toHaveLength(7);
  });

  test("drawn by the conversation's own rows, on a cache of its own, walking a step per card", () => {
    const screen = app("preview/kit/approval.tsx");
    expect(screen).toContain(
      "<MessageRow message={messageOf(s.approval)} grouped={false} meId={PREVIEW_ME} readOnly />",
    );
    expect(screen).toContain("const look = useConversationLook(false, undefined, PREVIEW_CHANNEL);");
    for (const piece of [
      "<QueryClientProvider client={cache}>",
      "<ApiProvider client={api}>",
      "<WorkspaceRowData>",
      "<ConversationRowData channelId={PREVIEW_CHANNEL}>",
      "<AskStoreProvider store={asks}>",
      "<RowLookContext.Provider value={look}>",
    ])
      expect({ piece, there: screen.includes(piece) }).toEqual({ piece, there: true });
    // The bar's room on top as the conversation's list keeps it, each card scrolled to where the first stands.
    expect(screen).toContain("paddingTop: headerHeight + 8");
    expect(screen).toContain('{ name: "done", ms: 0 }');
    expect(screen).toContain("scroll.current?.scrollTo({ y: Math.max(0, at - start), animated: false });");
    // Only in measuring builds: the kit's stack leaves for the app's start in any other.
    const kit = app("preview/kit/_layout.tsx");
    expect(kit).toContain('<Stack.Screen name="approval" options={page} />');
    expect(kit).toContain('return PERF_BENCH ? <KitStack /> : <LandOn href="/" />;');
  });
});
