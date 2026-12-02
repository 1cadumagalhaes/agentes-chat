import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { approvalTitle } from "@agenteschat/client/lib/approval-words";
import { whereOnCard } from "../../src/features/approvals/logic";
import { hasOwnMark } from "../../src/features/connectors/logic";
import { APPROVAL_STATES, PREVIEW_APPROVALS } from "../../src/features/preview/approval-states";
import { translator } from "./fixtures";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src/features", path), "utf8");
/** A function's source, up to the next declaration at the file's top level. */
const fn = (source: string, name: string) => {
  const start = source.indexOf(`function ${name}(`);
  expect({ name, found: start >= 0 }).toEqual({ name, found: true });
  const ends = ["\nfunction ", "\nexport ", "\nconst "].map((next) => source.indexOf(next, start + 1));
  return source.slice(start, Math.min(...ends.filter((at) => at > 0)));
};
/** A style's line in a file's `StyleSheet`. */
const style = (source: string, name: string) => {
  const start = source.indexOf(`\n  ${name}: {`);
  expect({ name, found: start >= 0 }).toEqual({ name, found: true });
  return source.slice(start, source.indexOf("},\n", start) + 1);
};

describe("the approval card in a conversation", () => {
  test("one time: when it was asked while it waits, when it was decided once it is, never both", () => {
    const card = fn(src("chat/asks.tsx"), "AskCard");
    // While it waits the message's time ends the top line; once it ends with a time of its own, the result line's is
    // the only one.
    expect(card).toContain("const asked = bubbleHead && !(ended && answer?.time) ? bubbleHead.time : null;");
    expect(card.match(/bubbleHead\.time/g)).toHaveLength(1);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the component's own template, read as source text
    expect(fn(src("chat/asks.tsx"), "AskResult")).toContain("`${answer.words} · ${answer.time}`");
    // A decision's own time, or an expired one's deadline (expiring records no decision), as the web dates it.
    const answer = fn(src("chat/cards.tsx"), "useApprovalAnswer");
    expect(answer).toContain("const endedAt = approvalEndedAt(a);");
    expect(answer).toContain("time: endedAt ? when.short(endedAt) : undefined,");
    // A message that is only a request dates itself on its card, in every look but compact's (its times are on the
    // pull): the name line over it keeps none.
    const row = src("chat/MessageRow.tsx");
    expect(row).toContain(
      "const bubbleHead = askOnly && !compact ? { who: askAlone ? who(true) : null, time: when.time(m.createdAt) } : null;",
    );
    expect(row).toContain("{inBubble || compact || askOnly ? null : (");
  });

  test("an ending with no time of its own keeps the asked one: a card of several, every request decided", () => {
    const cards = src("chat/cards.tsx");
    const group = fn(cards, "ApprovalGroupAsk");
    // Its requests all decided, the card ends with no answer of its own (each item says how it ended)...
    expect(group).toContain("ended={waiting.length === 0}");
    expect(group).not.toContain("answer=");
    // ...and no item carries a time: the asked time on the top line stays the card's one.
    const item = fn(cards, "ApprovalGroupItem");
    for (const gone of ["when.time(", "when.short(", "decidedAt"])
      expect([gone, item.includes(gone)]).toEqual([gone, false]);
  });

  test("decided, it folds: its title and one line of how it ended in that state's color, no hairline, no buttons", () => {
    const asks = src("chat/asks.tsx");
    const card = fn(asks, "AskCard");
    expect(card).toContain("const folded = Boolean(heading && answer);");
    // Where it acted goes with the rest: the title and how it ended stay.
    expect(card).toContain("{heading.where && !folded ? (");
    const folded = card.slice(card.indexOf("{answer && folded ? ("), card.indexOf(") : answer ? ("));
    expect(folded).toContain("<AskResult answer={answer} />");
    expect(folded).not.toContain("styles.edge");
    // One line in its state's color: green when it went through, red when refused, quiet otherwise.
    const result = fn(asks, "AskResult");
    expect(result).toContain("const tone = answer.done ? c.ok : answer.refused ? c.danger : c.muted;");
    expect(result).toContain("{ color: tone }");
    expect(result).toContain('name={answer.done ? "check" : "x"}');
    expect(result).not.toContain("styles.edge");
    // Nothing to decide on it any more, and no hairline over the decision while it waits either.
    expect(card).toContain(") : ended || (heading && !foot) ? null : (");
    expect(card).toContain("<Animated.View exiting={reduced ? undefined : FADE_OUT} style={styles.footSlot}>");
    const cards = src("chat/cards.tsx");
    expect(fn(cards, "useApprovalAnswer")).toContain('refused: a.status === "refused",');
    // Decided, the card says neither the agent's why nor what would have changed.
    const ask = fn(cards, "ApprovalAsk");
    expect(ask).toContain('lead={decided ? "" : (approvalWords(a) ?? "")}');
    expect(ask).toContain("const preview = decided ? undefined : change ? (");
  });

  test("on a card of several, a decided request folds the same way: its title and one result line", () => {
    const item = fn(src("chat/cards.tsx"), "ApprovalGroupItem");
    const decided = item.slice(item.indexOf('if (a.status !== "pending") {'), item.indexOf("<ApproveAlwaysInfo"));
    expect(decided).toContain("<AskResult");
    expect(decided).toContain('refused: a.status === "refused",');
    // Neither its values, nor its why, nor its buttons once decided.
    for (const gone of ["parseInline(detail)", "own.why", "<ApprovalLetter", "styles.itemActs"])
      expect([gone, decided.includes(gone)]).toEqual([gone, false]);
  });

  test("the top line wraps instead of cutting: the name keeps its line, the kind and its end go under it whole", () => {
    const asks = src("chat/asks.tsx");
    const card = fn(asks, "AskCard");
    expect(style(asks, "head")).toContain('flexWrap: "wrap"');
    // The kind and its end are one piece that grows into what the name leaves, wrapping again under the kind.
    const rest = style(asks, "headRest");
    for (const piece of ['flexWrap: "wrap"', "flexGrow: 1"])
      expect([piece, rest.includes(piece)]).toEqual([piece, true]);
    expect(card.indexOf("<View style={styles.headRest}>")).toBeGreaterThan(card.indexOf("{who ? <View"));
    expect(card.indexOf("<View style={styles.headEnd}>")).toBeGreaterThan(
      card.indexOf("<View style={styles.headRest}>"),
    );
    // The kind's words are never cut (they wrap at a large text size); who decides keeps no half of the line.
    expect(card).toContain('<Text variant="cardKind" style={styles.shrink}>');
    expect(style(asks, "headEnd")).not.toContain("maxWidth");
    expect(style(asks, "headEnd")).toContain('marginLeft: "auto"');
  });

  test("no tile and one shield: the kind's icon once, a connector's mark at the text's size, the app's own tools bare", () => {
    const asks = src("chat/asks.tsx");
    const card = fn(asks, "AskCard");
    for (const gone of ["plate", "heading.tile", '<Text variant="callout"'])
      expect([gone, card.includes(gone)]).toEqual([gone, false]);
    expect(card.match(/name=\{ASK_ICON\[kind\]\}/g)).toHaveLength(1);
    expect(card).toContain('<Text variant="cardTitle">{heading.title}</Text>');
    expect(card).toContain('<LineIcon variant="footnote" size={WHERE_MARK}>');
    expect(asks).toContain("export const WHERE_MARK = 14;");
    // Where: only what the title doesn't say; a connector's own name after its mark; the app's own tools, nothing.
    const github = { kind: "connector" as const, name: "GitHub", logo: true };
    const own = { kind: "builtin" as const, name: "agentes.chat tool" };
    expect(whereOnCard("acme/loja", "Atualizar a descrição do PR #128", github)).toEqual({
      card: "acme/loja",
      marked: true,
    });
    expect(whereOnCard("acme/app", "Rodar deploy em acme/app", github)).toEqual({ card: "GitHub", marked: true });
    expect(whereOnCard(null, "Rodar código python", own)).toEqual({ card: null, marked: false });
    expect(whereOnCard("#geral", "Postar em #geral", own)).toEqual({ card: null, marked: false });
    expect(whereOnCard("vendas.csv", "Rodar o script", own)).toEqual({ card: "vendas.csv", marked: false });
  });

  test("a service with no mark of its own goes by its name, never by a letter on a colored tile", () => {
    // A server with no icon, or the catalog still loading: its name in the words, once, and no mark.
    const acme = { kind: "connector" as const, name: "Acme", logo: false };
    expect(whereOnCard("projeto-x", "Sincronizar a base", acme)).toEqual({ card: "projeto-x · Acme", marked: false });
    expect(whereOnCard(null, "Sincronizar a base", acme)).toEqual({ card: "Acme", marked: false });
    // What has a mark: the catalog's one-color icon, its maker's own, a server's uploaded icon.
    expect(hasOwnMark({ iconUrl: "/connectors/acme.svg" })).toBe(true);
    expect(hasOwnMark({ iconUrl: "/brands/acme.svg" })).toBe(true);
    const uploaded =
      "/api/app/connector-icons/0f8fad5b-d9cb-469f-a165-70867728950e/7c9e6679-7425-40de-944b-e07fc1f90ae7/0123456789abcdef.png";
    expect(hasOwnMark(null, uploaded)).toBe(true);
    for (const none of [null, { iconUrl: null }, { iconUrl: "https://example.com/x.svg" }])
      expect([none, hasOwnMark(none)]).toEqual([none, false]);
    // The source says it, and the card and each request of a card of several draw a mark only then.
    const parts = src("approvals/parts.tsx");
    expect(parts).toContain("logo: hasOwnMark(def, custom?.image) };");
    const item = fn(src("chat/cards.tsx"), "ApprovalGroupItem");
    expect(item).toContain("const marked = source.logo && Boolean(summary);");
    expect(item).toContain(': [source.name, summary].filter(Boolean).join(" · ");');
  });

  test("on a card of several, no mark beside a run or a request: the kind line's shield is the only one", () => {
    const cards = src("chat/cards.tsx");
    for (const name of ["ApprovalGroupAsk", "ApprovalGroupItem"]) {
      const body = fn(cards, name);
      for (const gone of ["<ApprovalMark approval={a} size={20}", "<ApprovalMark approval={lead}", "itemMark", "tile:"])
        expect([name, gone, body.includes(gone)]).toEqual([name, gone, false]);
    }
    // A connector's own mark at the text's size, before its values, and only there.
    const item = fn(cards, "ApprovalGroupItem");
    expect(item.match(/<ApprovalMark /g)).toHaveLength(1);
    expect(item).toContain("<ApprovalMark approval={a} size={WHERE_MARK} bare />");
    // A run with no mark: its title and details from the card's edge.
    const asks = src("chat/asks.tsx");
    expect(asks).toContain("{well.tile ? <View style={styles.lineMark}>{well.tile}</View> : null}");
    expect(asks).toContain("untiled: { marginLeft: 0 },");
  });

  test("every state the preview draws has a title that says what will happen, never a bare verb", async () => {
    const pt = await translator("pt-BR");
    const titles = PREVIEW_APPROVALS.map((a) => approvalTitle(pt, a));
    for (const title of titles) expect(["Aprovar", "Publicar", ""]).not.toContain(title.trim());
    // The agent's own request reads as its summary.
    const asked = APPROVAL_STATES.find((s) => s.name === "3-waiting-bare-title")?.approval;
    expect(asked && approvalTitle(pt, asked)).toBe("Dar 15% de desconto na renovação anual da Loja Exemplo");
    const canceled = APPROVAL_STATES.find((s) => s.name === "6-cancelled")?.approval;
    expect(canceled && approvalTitle(pt, canceled)).toBe("Publicar a página de preços nova");
  });
});
