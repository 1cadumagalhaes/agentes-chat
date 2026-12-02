import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { approvalDetail, approvalPlace, whereOnCard } from "@agenteschat/client/lib/approval-review";
import { approvalTitle } from "@agenteschat/client/lib/approval-words";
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
/** The source between two of its own lines, both of which must be there. */
const between = (source: string, from: string, to: string) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  expect({ from, found: start >= 0 }).toEqual({ from, found: true });
  expect({ to, found: end > start }).toEqual({ to, found: true });
  return source.slice(start, end);
};

describe("the approval card in a conversation", () => {
  test("no kind line: no shield and no kind words on its top line, one request or several", () => {
    const cards = src("chat/cards.tsx");
    // Their titles say what they ask: the card of one request and the card of several are headless.
    for (const name of ["ApprovalAsk", "ApprovalGroupAsk"]) {
      const card = fn(cards, name);
      expect([name, /\n\s+headless\n/.test(card)]).toEqual([name, true]);
      for (const gone of ["kindNote", "asker=", "ASK_ICON", "askKindWords"])
        expect([name, gone, card.includes(gone)]).toEqual([name, gone, false]);
    }
    // A headless card draws neither the kind's icon nor its words; its top line holds who asks, who else decides and
    // when it was asked, and goes away when it has none of them (a DM, the compact look).
    const card = fn(src("chat/asks.tsx"), "AskCard");
    const kind = between(card, "{headless ? null : (", "{waits || asked ? (");
    expect(kind).toContain("name={ASK_ICON[kind]}");
    expect(kind).toContain("kindWords");
    expect(card).toContain("{headless && !who && !waits && !asked ? null : (");
    expect(card.indexOf("{who ? <View style={styles.who}>{who}</View> : null}")).toBeLessThan(
      card.indexOf("{headless ? null : ("),
    );
  });

  test("a secret's card keeps its kind words: its title is the agent's own label, which needn't say a secret is asked", () => {
    const secret = src("chat/SecretCard.tsx");
    expect(secret).toContain('kind="secret"');
    expect(secret).not.toMatch(/\bheadless\b/);
    expect(secret).toContain("heading={{ title: label, where: where || null }}");
  });

  test("no “Change when it asks” on the card, one request or several", () => {
    const cards = src("chat/cards.tsx");
    for (const gone of ["WhenAsksLink", "useWhenAsks", "approvalsLevel.", "when-asks"])
      expect([gone, cards.includes(gone)]).toEqual([gone, false]);
  });

  test("when its agent asks is on the request's own screen: a row that says what it changes, with the choice now", async () => {
    const sheet = src("approvals/ApprovalSheet.tsx");
    const row = between(sheet, "{when.shown ? (", ") : null}");
    expect(row).toContain('label={t("approvalsLevel.whenAsks", { name })}');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the component's own template, read as source text
    expect(row).toContain("value={t(`approvalsLevel.${when.level}.title`)}");
    // It changes in its row through the picker (the value's up-down mark), never on a screen of its own.
    expect(row).toContain("menu");
    expect(row).not.toContain("chevron");
    expect(row).toContain("onPress={when.open}");
    // While a choice saves, the row says the one asked for.
    expect(src("approvals/when-asks.tsx")).toContain(
      "const level = (change.isPending ? change.variables?.level : undefined) ?? approvalsLevelOf(agent);",
    );
    // The cards lead there: the card of one request by "See the whole request", each one on a card of several by its
    // words.
    const cards = src("chat/cards.tsx");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the component's own template, read as source text
    const opens = "onPress: () => router.push(`/approval/${a.id}`)";
    expect(fn(cards, "ApprovalAsk")).toContain(`see={{ label: t("approval.seeRequest"), ${opens} }}`);
    const item = fn(cards, "ApprovalGroupItem");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the component's own template, read as source text
    expect(item).toContain("onPress={() => router.push(`/approval/${a.id}`)}");
    expect(item).toContain('accessibilityHint={t("approval.seeRequest")}');
    // In words a person reads, with the agent's name: what it sets, then the choice.
    const pt = await translator("pt-BR");
    expect([pt("approvalsLevel.whenAsks", { name: "Ada" }), pt("approvalsLevel.risky.title")]).toEqual([
      "Quando Ada pede aprovação",
      "Só o arriscado",
    ]);
    const en = await translator("en");
    expect([en("approvalsLevel.whenAsks", { name: "Ada" }), en("approvalsLevel.risky.title")]).toEqual([
      "When Ada asks for approval",
      "Only what is risky",
    ]);
  });

  test("one time: when it was asked while it waits, when it was decided once it is, never both", () => {
    const card = fn(src("chat/asks.tsx"), "AskCard");
    // While it waits the message's time ends the top line; once it ends with a time of its own (its answer's, or every
    // request's on a card of several), the result lines' are the only ones.
    expect(card).toContain(
      'const asked = bubbleHead && !(ended && (answer?.time || over === "dated")) ? bubbleHead.time : null;',
    );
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

  test("a card of several: each decided request says when it ended; the asked time leaves once every one has", () => {
    const cards = src("chat/cards.tsx");
    const group = fn(cards, "ApprovalGroupAsk");
    // Its requests all decided, the card ends with no answer of its own: each item says how it ended, and when.
    expect(group).toContain("const dated = items.every((a) => approvalEndedAt(a) !== null);");
    expect(group).toContain('ended={waiting.length === 0 && (dated ? "dated" : true)}');
    expect(group).not.toContain("answer=");
    // Each one's time is the card of one request's: its decision's, or an expired one's deadline.
    expect(fn(cards, "ApprovalGroupItem")).toContain("const answer = useApprovalAnswer(a);");
  });

  test("decided, it folds: its title and one line of how it ended in that state's color, no hairline, no buttons", () => {
    const asks = src("chat/asks.tsx");
    const card = fn(asks, "AskCard");
    expect(card).toContain("const folded = Boolean(heading && answer);");
    // Where it acted goes with the rest: the title and how it ended stay.
    expect(card).toContain(
      "{heading.where && !folded ? <WhereLine where={heading.where} mark={heading.mark} /> : null}",
    );
    const folded = card.slice(card.indexOf("{answer && folded ? ("), card.indexOf(") : answer ? ("));
    expect(folded).toContain("<AskResult answer={answer} />");
    expect(folded).not.toContain("styles.edge");
    // One line in its state's color: green when it went through, red when refused, quiet otherwise.
    const result = fn(asks, "AskResult");
    expect(result).toContain("const tone = answer.done ? c.ok : answer.refused ? c.danger : c.muted;");
    expect(result).toContain("{ color: tone }");
    expect(result).toContain('name={answer.done ? "check" : "x"}');
    expect(result).not.toContain("styles.edge");
    // Nothing to decide on it any more, and no hairline over the decision while it waits either; no empty slot for a
    // decision when there is none to make (it would still take the card's gap).
    expect(card).toContain(") : ended || !foot ? null : (");
    expect(card).toContain("<Animated.View exiting={reduced ? undefined : FADE_OUT} style={styles.footSlot}>");
    const cards = src("chat/cards.tsx");
    expect(fn(cards, "useApprovalAnswer")).toContain('refused: a.status === "refused",');
    // Decided, the card says neither the agent's why nor what would have changed.
    const ask = fn(cards, "ApprovalAsk");
    expect(ask).toContain('lead={decided ? "" : (approvalWords(a) ?? "")}');
    expect(ask).toContain("const preview = decided ? undefined : change ? (");
  });

  test("on a card of several, a decided request folds as the card of one: its title, one result line and its time", () => {
    const item = fn(src("chat/cards.tsx"), "ApprovalGroupItem");
    const decided = between(item, "if (answer) {", "<ApproveAlwaysInfo");
    // The card of one request's answer (who decided, when, in its state's color, what can still be done), with the
    // line saying an approved one never ran under it.
    expect(decided).toContain("<AskResult");
    expect(decided).toContain('t("approval.line.notRun")');
    // Neither where it acts, nor its why, nor its buttons once decided.
    for (const gone of ["<WhereLine", "own.why", "styles.itemActs", "<Button"])
      expect([gone, decided.includes(gone)]).toEqual([gone, false]);
  });

  test("a card of several: each request a block, its own buttons under its words, never in a column beside them", () => {
    const cards = src("chat/cards.tsx");
    // The action line put the buttons beside the words while they fit, and squeezed the words to a letter or two a
    // line ("Renomea r o PR #131"): no request or run on the card lays out that way.
    expect(cards).not.toContain("ACT_LINE");
    const item = fn(cards, "ApprovalGroupItem");
    const live = item.slice(item.indexOf("<ApproveAlwaysInfo"));
    // Its words, the card's whole width (code drawn as code), then its buttons under them.
    const words = between(live, "<Pressable", "</Pressable>");
    expect(words).toContain("style={({ pressed }) => [styles.itemWords, pressed && styles.pressed]}");
    expect(words).toContain("{title}");
    expect(words).toContain("<Spans inline={parseInline(own.why)} />");
    expect(words).not.toContain("numberOfLines");
    expect(live.indexOf("</Pressable>")).toBeLessThan(live.indexOf("<View style={styles.itemActs}>"));
    expect(style(cards, "itemWords")).toContain('alignSelf: "stretch"');
    // A run among others: its head and "See each one" over its buttons too.
    const run = between(fn(cards, "ApprovalGroupAsk"), "const runBlock = ", "const partial =");
    expect(run.indexOf("{head(run)}")).toBeLessThan(run.indexOf("{parts?.acts}"));
    expect(run.indexOf('t("approval.run.show")')).toBeLessThan(run.indexOf("{parts?.acts}"));
  });

  test("a card of several says where each request acts as the card of one does: in words, never its raw values", async () => {
    const cards = src("chat/cards.tsx");
    const item = fn(cards, "ApprovalGroupItem");
    // The card of one request's title and where, from the same helpers: the raw values ("Owner: acme · Repo: loja ·
    // Pull number: 131") came from the values helper, which no card here reads any more.
    expect(item).toContain("const title = approvalHeadline(t, a, i18n.language);");
    expect(item).toContain("const where = useApprovalWhere(a, title);");
    expect(item).toContain("mark={where.marked ? <ApprovalMark approval={a} size={WHERE_MARK} bare /> : null}");
    expect(fn(cards, "ApprovalAsk")).toContain("const where = useApprovalWhere(a, title);");
    for (const gone of ["approvalSummary", "approvalDetail", "approvalValues", "approvalTable"])
      expect([gone, cards.includes(gone)]).toEqual([gone, false]);
    // One line for both, the mark at the text's size on the words' first line.
    const line = fn(src("chat/asks.tsx"), "WhereLine");
    expect(line).toContain('<LineIcon variant="footnote" size={WHERE_MARK}>');
    expect(item).toContain("<WhereLine");
    // State 9's change to a pull request: "acme/loja" after GitHub's mark, and the same words from the line every list
    // of requests reads (its values, "Owner: acme · Repo: loja · Pull number: 131 · Title: …", came from there).
    const change = APPROVAL_STATES.find((s) => s.name === "9-several")?.also?.find((a) => a.connector === "github");
    if (!change) throw new Error("state 9 holds a connector's change");
    const title = approvalTitle(await translator("pt-BR"), change);
    expect(title).toBe("Renomear o PR #131");
    expect(whereOnCard(approvalPlace(change), title, { kind: "connector", name: "GitHub", logo: true })).toEqual({
      card: "acme/loja",
      marked: true,
    });
    expect(approvalDetail(change, { title, service: "GitHub" })).toBe("acme/loja");
    expect(approvalDetail(change)).toBe("acme/loja");
  });

  test("no phone card shows the values a request runs with: a connector's line says where it acts, in words", async () => {
    const pt = await translator("pt-BR");
    // Every connector's request the preview draws: its line is the card's own where, never a list of its values.
    const github = { kind: "connector" as const, name: "GitHub", logo: true };
    const connectors = PREVIEW_APPROVALS.filter((a) => a.connector);
    expect(connectors.length).toBeGreaterThanOrEqual(4);
    for (const a of connectors) {
      const title = approvalTitle(pt, a);
      const line = approvalDetail(a, { title, service: "GitHub" });
      expect([a.id, line]).toEqual([a.id, whereOnCard(approvalPlace(a), title, github).card]);
      expect([a.id, /: |=/.test(line)]).toEqual([a.id, false]);
    }
    // The one-line list of values is gone, and only these lists read a request's line: a task's screen draws a
    // connector's where as the conversation's card does (its mark, the place in words), the right hand's digest names
    // where each acts, and the request's details screen reads it for the app's own tools only, over all its values.
    const root = join(import.meta.dir, "../../src");
    const sources = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
    const read = (f: string) => readFileSync(join(root, f), "utf8");
    for (const f of sources) expect([f, read(f).includes("approvalSummary")]).toEqual([f, false]);
    expect(sources.filter((f) => read(f).includes("approvalDetail(")).sort()).toEqual([
      "features/ai/OfferApprovals.tsx",
      "features/approvals/RequestScreens.tsx",
      "features/task-manager/TaskScreen.tsx",
    ]);
    const ask = fn(src("task-manager/TaskScreen.tsx"), "AskOk");
    expect(ask).toContain("const where = useApprovalWhere(a, title);");
    expect(ask).toContain("const detail = a.connector ? null : approvalDetail(a);");
    expect(ask).toContain("mark={where.marked ? <ApprovalMark approval={a} size={WHERE_MARK} bare /> : null}");
    expect(ask.indexOf("<WhereLine")).toBeLessThan(ask.indexOf("{detail}"));
    const details = src("approvals/RequestScreens.tsx");
    expect(details).toContain("const detail = !a.connector && !a.email ? approvalDetail(a) : null;");
    expect(details).toContain("const facts = approvalTable(a, Number.POSITIVE_INFINITY, nameOf, true);");
  });

  test("the top line wraps instead of cutting: the name keeps its line, the rest goes under it whole", () => {
    const asks = src("chat/asks.tsx");
    const card = fn(asks, "AskCard");
    expect(style(asks, "head")).toContain('flexWrap: "wrap"');
    // The kind (on a card that has one) and its end are one piece that grows into what the name leaves, wrapping again
    // under the kind.
    const rest = style(asks, "headRest");
    for (const piece of ['flexWrap: "wrap"', "flexGrow: 1"])
      expect([piece, rest.includes(piece)]).toEqual([piece, true]);
    expect(card.indexOf("<View style={styles.headRest}>")).toBeGreaterThan(card.indexOf("{who ? <View"));
    expect(card.indexOf("<View style={styles.headEnd}>")).toBeGreaterThan(
      card.indexOf("<View style={styles.headRest}>"),
    );
    // The kind's words are never cut (they wrap at a large text size); who decides keeps no half of the line, and with
    // no kind the end still sits at the line's end.
    expect(card).toContain('<Text variant="cardKind" style={styles.shrink}>');
    expect(style(asks, "headEnd")).not.toContain("maxWidth");
    expect(style(asks, "headEnd")).toContain('marginLeft: "auto"');
  });

  test("no tile and no plate: a connector's mark at the text's size, the app's own tools and a mailbox bare", () => {
    const asks = src("chat/asks.tsx");
    const card = fn(asks, "AskCard");
    for (const gone of ["plate", "heading.tile", '<Text variant="callout"'])
      expect([gone, card.includes(gone)]).toEqual([gone, false]);
    expect(card).toContain('<Text variant="cardTitle">{heading.title}</Text>');
    expect(asks).toContain("export const WHERE_MARK = 14;");
    // No message on a plate inside a request of a card of several: the request's screen shows it whole.
    const item = fn(src("chat/cards.tsx"), "ApprovalGroupItem");
    for (const gone of ["ApprovalLetter", "sunken", "borderRadius"])
      expect([gone, item.includes(gone)]).toEqual([gone, false]);
    // Where: only a connector's, only what the title doesn't say, its own name after its mark; the app's own tools and
    // a mailbox, nothing.
    const github = { kind: "connector" as const, name: "GitHub", logo: true };
    const own = { kind: "builtin" as const, name: "agentes.chat tool" };
    const mail = { kind: "mail" as const, name: "ana@acme.com" };
    expect(whereOnCard("acme/loja", "Atualizar a descrição do PR #128", github)).toEqual({
      card: "acme/loja",
      marked: true,
    });
    expect(whereOnCard("acme/app", "Rodar deploy em acme/app", github)).toEqual({ card: "GitHub", marked: true });
    expect(whereOnCard(null, "Rodar código python", own)).toEqual({ card: null, marked: false });
    expect(whereOnCard("#geral", "Postar em #geral", own)).toEqual({ card: null, marked: false });
    expect(whereOnCard("vendas.csv", "Rodar o script", own)).toEqual({ card: null, marked: false });
    expect(whereOnCard(null, "Responder a ana@acme.com", mail)).toEqual({ card: null, marked: false });
    // The request's screen keeps the mailbox it goes from.
    const where = fn(src("approvals/parts.tsx"), "useApprovalWhere");
    expect(where).toContain("return { card: null, marked: false, target: from };");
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
    expect(src("approvals/parts.tsx")).toContain("logo: hasOwnMark(def, custom?.image) };");
  });

  test("on a card of several, no mark beside a run or a request: a connector's only, on its line of where it acts", () => {
    const cards = src("chat/cards.tsx");
    for (const name of ["ApprovalGroupAsk", "ApprovalGroupItem"]) {
      const body = fn(cards, name);
      for (const gone of ["<ApprovalMark approval={a} size={20}", "<ApprovalMark approval={lead}", "itemMark", "tile:"])
        expect([name, gone, body.includes(gone)]).toEqual([name, gone, false]);
    }
    // A connector's own mark at the text's size, before where it acts, and only there.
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
