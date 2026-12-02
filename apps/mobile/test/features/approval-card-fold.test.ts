import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { approvalTitle } from "@agenteschat/client/lib/approval-words";
import { whereOnCard } from "../../src/features/approvals/logic";
import { APPROVAL_STATES } from "../../src/features/preview/approval-states";
import { translator } from "./fixtures";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src/features", path), "utf8");
/** A function's source, up to the next declaration at the file's top level. */
const fn = (source: string, name: string) => {
  const start = source.indexOf(`function ${name}(`);
  expect({ name, found: start >= 0 }).toEqual({ name, found: true });
  const ends = ["\nfunction ", "\nexport ", "\nconst "].map((next) => source.indexOf(next, start + 1));
  return source.slice(start, Math.min(...ends.filter((at) => at > 0)));
};

describe("the approval card in a conversation", () => {
  test("one time: when it was asked while it waits, when it was decided once it is, never both", () => {
    const card = fn(src("chat/asks.tsx"), "AskCard");
    // While it waits the message's time ends the top line; once it ends, the result line's is the only one.
    expect(card).toContain("const asked = bubbleHead && !ended ? bubbleHead.time : null;");
    expect(card.match(/bubbleHead\.time/g)).toHaveLength(1);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the component's own template, read as source text
    expect(card).toContain("`${answer.words} · ${answer.time}`");
    expect(fn(src("chat/cards.tsx"), "useApprovalAnswer")).toContain(
      "time: a.decidedAt ? when.short(a.decidedAt) : undefined,",
    );
    // A message that is only a request dates itself on its card, in every look but compact's (its times are on the
    // pull): the name line over it keeps none.
    const row = src("chat/MessageRow.tsx");
    expect(row).toContain(
      "const bubbleHead = askOnly && !compact ? { who: askAlone ? who(true) : null, time: when.time(m.createdAt) } : null;",
    );
    expect(row).toContain("{inBubble || compact || askOnly ? null : (");
  });

  test("decided, it folds: its title and one line of how it ended in that state's color, no hairline, no buttons", () => {
    const card = fn(src("chat/asks.tsx"), "AskCard");
    expect(card).toContain("const folded = Boolean(heading && answer);");
    // Where it acted goes with the rest: the title and how it ended stay.
    expect(card).toContain("{heading.where && !folded ? (");
    expect(card).toContain("const tone = answer?.done ? c.ok : answer?.refused ? c.danger : c.muted;");
    const folded = card.slice(card.indexOf("{answer && folded ? ("), card.indexOf(") : answer ? ("));
    expect(folded).not.toContain("styles.edge");
    expect(folded).toContain("{ color: tone }");
    expect(folded).toContain('name={answer.done ? "check" : "x"}');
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

  test("no tile and one shield: the kind's icon once, a connector's mark at the text's size, the app's own tools bare", () => {
    const asks = src("chat/asks.tsx");
    const card = fn(asks, "AskCard");
    for (const gone of ["plate", "heading.tile", '<Text variant="callout"'])
      expect([gone, card.includes(gone)]).toEqual([gone, false]);
    expect(card.match(/<Icon name=\{ASK_ICON\[kind\]\}/g)).toHaveLength(1);
    expect(card).toContain('<Text variant="cardTitle">{heading.title}</Text>');
    expect(card).toContain('<LineIcon variant="footnote" size={WHERE_MARK}>');
    expect(asks).toContain("export const WHERE_MARK = 14;");
    // Where: only what the title doesn't say; a connector's own name after its mark; the app's own tools, nothing.
    const github = { kind: "connector" as const, name: "GitHub" };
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

  test("every state the preview draws has a title that says what will happen, never a bare verb", async () => {
    const pt = await translator("pt-BR");
    const titles = APPROVAL_STATES.map((s) => approvalTitle(pt, s.approval));
    for (const title of titles) expect(["Aprovar", "Publicar", ""]).not.toContain(title.trim());
    // The agent's own request reads as its summary.
    const asked = APPROVAL_STATES.find((s) => s.name === "3-waiting-bare-title")?.approval;
    expect(asked && approvalTitle(pt, asked)).toBe("Dar 15% de desconto na renovação anual da Loja Exemplo");
    const canceled = APPROVAL_STATES.find((s) => s.name === "6-cancelled")?.approval;
    expect(canceled && approvalTitle(pt, canceled)).toBe("Publicar a página de preços nova");
  });
});
