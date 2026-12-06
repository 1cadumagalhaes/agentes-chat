import { describe, expect, test } from "bun:test";
import { capabilitiesOf } from "../src/bundle";
import { AtoController } from "../src/runtime";
import { button, contentOf, drawEverything, example, findAll, one, reread, top, withNames } from "./examples";
import { memoryHost, settle } from "./helpers";

/**
 * The knowledge base example (ADR 0275) used as a team would: its articles come with the package (§12) and read in
 * the person's language, people say whether one helped (one vote each, changed in place) and ask questions that
 * people and agents answer.
 */

const knowledge = () => example("knowledge");
const NAMES = { u1: "Ana Souza", u2: "Bruno Lima", u3: "Carla Mendes", helper: "Helper" };

function seed(locale = "en") {
  return memoryHost({
    articles: contentOf(knowledge(), "articles", locale),
    questions: [
      {
        id: "q1",
        question: "Can I carry days off over to next year?",
        article: "time-off",
        status: "open",
        createdBy: "user:u2",
      },
      {
        id: "q2",
        question: "Where is the IT app?",
        article: "remote-access",
        status: "answered",
        createdBy: "user:u3",
      },
      { id: "q3", question: "Who orders chairs for the office?", status: "open", createdBy: "user:u1" },
    ],
    answers: [
      {
        id: "a1",
        question: "q2",
        article: "remote-access",
        body: "It came with your laptop.",
        createdBy: "agent:helper",
      },
    ],
    feedback: [
      { article: "first-week", category: "start", person: "u2", helpful: true, createdBy: "user:u2" },
      { article: "first-week", category: "start", person: "u3", helpful: true, createdBy: "user:u3" },
      {
        article: "time-off",
        category: "policies",
        person: "u2",
        helpful: false,
        comment: "It doesn't say what happens in March.",
        createdBy: "user:u2",
      },
      { article: "security", category: "policies", person: "u3", helpful: true, createdBy: "user:u3" },
    ],
  });
}

describe("the knowledge base example", () => {
  test("reads clean, comes with its articles in both languages, and says what it can do", () => {
    const bundle = knowledge();
    expect(bundle.manifest.id).toBe("acme.knowledge");
    expect(bundle.guide).toContain("# Knowledge base");
    expect(bundle.readmes["pt-BR"]).toContain("Base de conhecimento");
    expect(Object.keys(bundle.views).sort()).toEqual([
      "article",
      "ask-question",
      "feedback-note",
      "insights",
      "library",
      "question",
      "questions",
    ]);
    // Articles are only read, by everyone; agents read the votes but never vote. A question about an article is
    // answered on its page (ADR 0275): nothing sends the reader to a conversation.
    expect(capabilitiesOf(bundle)).toEqual({
      tables: [
        { name: "answers", agents: { read: true, write: true, delete: false } },
        { name: "articles", agents: { read: true, write: false, delete: false } },
        { name: "feedback", agents: { read: true, write: false, delete: false } },
        { name: "questions", agents: { read: true, write: true, delete: false } },
      ],
      writes: [
        "answers.insert",
        "feedback.insert",
        "feedback.update",
        "questions.delete",
        "questions.insert",
        "questions.update",
      ],
      pages: ["library", "questions", "insights"],
      links: true,
      ask: false,
      agentRuns: true,
      videos: false,
      embeds: false,
      sensitive: ["questions.delete"],
      connections: [],
    });
    expect(bundle.ops["feedback.update"]).toEqual(["comment", "helpful"]);

    const articles = contentOf(bundle, "articles").reverse();
    expect(articles).toHaveLength(12);
    const byCategory: Record<string, number> = {};
    for (const a of articles) byCategory[String(a.category)] = (byCategory[String(a.category)] ?? 0) + 1;
    expect(byCategory).toEqual({ start: 3, work: 3, policies: 2, benefits: 2, howto: 2 });
    // Related articles name articles that exist.
    const ids = new Set(articles.map((a) => a.id));
    expect(articles.flatMap((a) => String(a.related).split(",")).filter((id) => !ids.has(id))).toEqual([]);
    // Every text in both languages, none left as its key.
    const unread = ["en", "pt-BR"].flatMap((locale) =>
      contentOf(bundle, "articles", locale).flatMap((a) =>
        Object.entries(a)
          .filter(([, v]) => typeof v === "string" && /^(kb|owner)\./.test(v))
          .map(([k]) => `${locale} ${a.id}.${k}`),
      ),
    );
    expect(unread).toEqual([]);
    expect(contentOf(bundle, "articles", "pt-BR").at(-1)?.title).toBe("Sua primeira semana na Acme");
  });

  test("the library filters by category and shows the most helpful articles and the open questions", async () => {
    const c = new AtoController(knowledge(), { ...withNames(seed("pt-BR"), NAMES, "pt-BR") }, { view: "library" });
    await settle();
    const [all, helpful, open] = findAll(top(c).root, "List");
    expect(all?.rows).toHaveLength(12);
    expect(helpful?.rows.map((r) => [r.title, r.meta])).toEqual([
      ["Sua primeira semana na Acme", "2 votos"],
      ["Contas e aparelhos seguros", "1 voto"],
    ]);
    expect(open?.rows.map((r) => r.title)).toEqual([
      "Who orders chairs for the office?",
      "Can I carry days off over to next year?",
    ]);

    one(c, "Segmented").change("howto");
    await reread();
    expect(findAll(top(c).root, "List")[0]?.rows.map((r) => [r.title, r.meta])).toEqual([
      ["Configure sua assinatura de e-mail", "2 min de leitura"],
      ["Conecte-se fora do escritório", "3 min de leitura"],
    ]);
    expect(one(c, "Section", (s) => s.title === "Passo a passo").description).toBe("2 artigos");
    c.dispose();
  });

  test("an article reads in parts, and “Did this help?” keeps one vote per person, changed in place", async () => {
    const m = seed();
    const c = new AtoController(knowledge(), withNames(m, NAMES), { view: "article", params: { id: "time-off" } });
    await settle();
    expect(top(c).title).toBe("Time off and holidays");
    const headings = findAll(top(c).root, "Text")
      .filter((t) => t.style === "heading")
      .map((t) => t.value);
    expect(headings).toEqual(["Booking days off", "When you're sick", "Before you go"]);
    expect(one(c, "Notice").title).toBe("Tip");

    button(c, "Yes").press();
    await settle();
    expect(m.writes.at(-1)).toEqual({
      op: "insert",
      table: "feedback",
      values: { article: "time-off", category: "policies", person: "u1", helpful: true },
    });
    expect(m.toasts.at(-1)).toBe("Thanks for saying");
    await reread();
    expect(button(c, "Yes").disabled).toBe(true);
    expect(one(c, "Text", (t) => t.value.startsWith("Helped")).value).toBe("Helped 1 of 2");

    // Changing the vote updates the same record, then asks what was missing.
    button(c, "Not really").press();
    await settle();
    expect(m.writes.at(-1)).toMatchObject({ op: "update", table: "feedback", values: { helpful: false } });
    expect(m.tables.get("feedback")?.filter((f) => f.article === "time-off" && f.person === "u1")).toHaveLength(1);
    expect(top(c).view).toBe("feedback-note");
    const form = one(c, "Form");
    form.set("comment", "How sick days work for part-time people.");
    form.submit();
    await settle();
    expect(m.writes.at(-1)).toMatchObject({
      op: "update",
      table: "feedback",
      values: { comment: "How sick days work for part-time people." },
    });
    expect(top(c).view).toBe("article");
    await reread();
    expect(one(c, "Text", (t) => t.value.startsWith("You said")).value).toBe(
      "You said it was missing: How sick days work for part-time people.",
    );
    c.dispose();
  });

  test("an article's two question boxes say who answers: an agent for the reader alone, or the team for everyone", async () => {
    const m = seed();
    const c = new AtoController(knowledge(), withNames(m, NAMES), { view: "article", params: { id: "time-off" } });
    await settle();
    // The agent's answer comes back to the page, and only the reader sees it (ADR 0275).
    expect(one(c, "Section", (s) => s.title === "Have a question?").description).toBe(
      "An agent answers from the article, right here. Only you see the answer.",
    );
    expect(one(c, "Form").submitLabel).toBe("Ask an agent");
    // The box under it posts the question on the article, for everyone to see and answer.
    expect(one(c, "Section", (s) => s.title === "Questions about this article").description).toBe(
      "Anyone can answer. Agents answer from the articles.",
    );
    expect(one(c, "Composer").placeholder).toBe("Ask the team about this article");
    expect(await one(c, "Composer").submit("Do unused days off carry over?")).toBe(true);
    await settle();
    expect(m.writes.at(-1)).toEqual({
      op: "insert",
      table: "questions",
      values: { question: "Do unused days off carry over?", article: "time-off", status: "open" },
    });
    expect(m.toasts.at(-1)).toBe("Question sent");
    c.dispose();
  });

  test("a question gets answers in place; someone else's answer marks it answered", async () => {
    const m = seed();
    const c = new AtoController(knowledge(), withNames(m, NAMES), { view: "question", params: { id: "q1" } });
    await settle();
    expect(one(c, "Text", (t) => t.style === "title").value).toBe("Can I carry days off over to next year?");
    expect(await one(c, "Composer").submit("Only until March, then they're gone.")).toBe(true);
    await settle();
    expect(m.tables.get("answers")?.at(-1)).toMatchObject({
      question: "q1",
      article: "time-off",
      body: "Only until March, then they're gone.",
    });
    expect(m.tables.get("questions")?.find((q) => q.id === "q1")?.status).toBe("answered");
    c.dispose();

    // Ana's own question stays open when she adds to it.
    const own = new AtoController(knowledge(), withNames(m, NAMES), { view: "question", params: { id: "q3" } });
    await settle();
    await one(own, "Composer").submit("Asking for the new desks on the second floor.");
    await settle();
    expect(m.tables.get("questions")?.find((q) => q.id === "q3")?.status).toBe("open");
    own.dispose();

    // An agent's answer says it came from the articles.
    const answered = new AtoController(knowledge(), withNames(m, NAMES), { view: "question", params: { id: "q2" } });
    await settle();
    expect(one(answered, "Thread").messages.map((x) => [x.author.kind, x.label, x.tag])).toEqual([
      ["agent", "Helper", "from the articles"],
    ]);
    answered.dispose();
  });

  test("asking the team from a search that found nothing writes the question and opens it", async () => {
    const m = seed();
    const c = new AtoController(knowledge(), withNames(m, NAMES), { view: "library" });
    await settle();
    one(c, "SearchField").change("parking");
    await reread();
    expect(findAll(top(c).root, "List")[0]?.rows).toEqual([]);
    button(c, "Ask the team").press();
    await settle();
    expect(top(c).view).toBe("ask-question");
    const form = one(c, "Form");
    expect(form.values.question).toBe("parking");
    form.set("question", "Is there parking for bikes?");
    form.submit();
    await settle();
    expect(m.writes.at(-1)).toMatchObject({
      op: "insert",
      table: "questions",
      values: { question: "Is there parking for bikes?", status: "open" },
    });
    expect(m.toasts.at(-1)).toBe("Question sent");
    expect(top(c).view).toBe("question");
    c.dispose();
  });

  test("every screen draws with no formula going wrong, in both languages", async () => {
    const articles = contentOf(knowledge(), "articles").map((a) => ({ view: "article", params: { id: a.id } }));
    const errors = await drawEverything(knowledge, (locale) => seed(locale), NAMES, [
      { view: "library" },
      ...articles,
      { view: "article", params: { id: "gone" } },
      { view: "questions" },
      { view: "question", params: { id: "q1" } },
      { view: "question", params: { id: "q2" } },
      { view: "question", params: { id: "gone" } },
      { view: "ask-question", params: { article: "security" } },
      { view: "ask-question" },
      { view: "feedback-note", params: { article: "time-off" } },
      { view: "insights" },
    ]);
    expect(errors).toEqual([]);
  });
});
