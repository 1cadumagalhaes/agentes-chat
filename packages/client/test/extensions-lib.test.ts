import { describe, expect, test } from "bun:test";
import type { ConfirmRequest, RChart, REmbed, RNode, RVideo } from "@agenteschat/ato/runtime";
import type { TFunction } from "i18next";
import {
  askTarget,
  chartIsEmpty,
  chartSpecOf,
  confirmWords,
  contentText,
  coverSourceOf,
  extensionsSettingsUrl,
  fieldProblemText,
  hostOf,
  isContactLink,
  isWebAddress,
  levelsOffered,
  levelTextKey,
  pageEmptyKey,
  paramsForView,
  problemText,
  threadTime,
  videoNote,
  viewParamsOf,
} from "../src/lib/extensions";

// What the web and the phone both say and draw for an extension's screens (ADR 0275 §8).

const chart = (kind: RChart["kind"], unit: string | null = "R$"): RChart => ({
  type: "Chart",
  key: "c",
  kind,
  title: null,
  unit,
  moneyDigits: null,
  note: null,
  points: [
    { label: "Lead", value: 48000 },
    { label: "Won", value: 12000 },
  ],
});

describe("an extension's chart as a widget's spec", () => {
  test("each kind takes the widget that draws it, with the unit where the widget shows one", () => {
    expect(chartSpecOf(chart("bars"))).toEqual({
      kind: "bars",
      labels: ["Lead", "Won"],
      values: [48000, 12000],
      unit: "R$",
    });
    expect(chartSpecOf(chart("line", null))).toEqual({ kind: "line", labels: ["Lead", "Won"], values: [48000, 12000] });
    expect(chartSpecOf(chart("rank"))).toEqual({
      kind: "rank",
      rows: [
        { label: "Lead", value: 48000 },
        { label: "Won", value: 12000 },
      ],
      unit: "R$",
    });
    // A funnel's steps are counts: no unit.
    expect(chartSpecOf(chart("funnel"))).toEqual({
      kind: "funnel",
      steps: [
        { label: "Lead", value: 48000 },
        { label: "Won", value: 12000 },
      ],
    });
    expect(chartSpecOf(chart("share", "%"))).toMatchObject({ kind: "share", unit: "%" });
  });

  test("money keeps its currency's fraction digits in every kind that writes values", () => {
    for (const kind of ["bars", "line", "rank", "funnel"] as const)
      expect(chartSpecOf({ ...chart(kind), moneyDigits: 2 })).toMatchObject({ kind, moneyDigits: 2 });
    expect(chartSpecOf(chart("bars"))).not.toHaveProperty("moneyDigits");
  });
});

describe("a chart with nothing to show (ADR 0275)", () => {
  const KINDS: RChart["kind"][] = ["bars", "line", "rank", "funnel", "share"];
  const points = (...values: number[]) => values.map((value, i) => ({ label: `Step ${i + 1}`, value }));

  test("no items, or every value 0, in every kind; one value that isn't 0 draws it", () => {
    for (const kind of KINDS) {
      expect(chartIsEmpty({ ...chart(kind), points: [] })).toBe(true);
      expect(chartIsEmpty({ ...chart(kind), points: points(0, 0, 0) })).toBe(true);
      expect(chartIsEmpty({ ...chart(kind), points: points(0, 3, 0) })).toBe(false);
      expect(chartIsEmpty({ ...chart(kind), points: points(-2, 0) })).toBe(false);
      expect(chartIsEmpty(chart(kind))).toBe(false);
    }
  });
});

describe("a video's cover picture (ADR 0275 §11)", () => {
  test("asked by a site's video address, or by a file's poster; nothing for an address that doesn't play", () => {
    const youtube = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const embed = (video: unknown) => ({ type: "Embed", source: youtube, video }) as unknown as REmbed;
    const file = (poster: string | null, playable = true) =>
      ({
        type: "Video",
        source: "https://cdn.acme.example/v/a.mp4",
        file: playable ? {} : null,
        poster,
      }) as unknown as RVideo;
    expect(coverSourceOf(embed({ provider: "youtube", id: "dQw4w9WgXcQ" }))).toBe(youtube);
    expect(coverSourceOf(embed(null))).toBeNull();
    expect(coverSourceOf(file("https://cdn.acme.example/c/a.jpg"))).toBe("https://cdn.acme.example/c/a.jpg");
    expect(coverSourceOf(file(null))).toBeNull();
    expect(coverSourceOf(file("https://cdn.acme.example/c/a.jpg", false))).toBeNull();
  });
});

describe("why a video can't play (ADR 0275 §11)", () => {
  const media = (type: "Video" | "Embed", source: string): RVideo | REmbed =>
    ({ type, key: "m", source, file: null, video: null, address: source, title: null, start: 0 }) as unknown as RVideo;

  test("an address that is neither a video file nor on YouTube, Vimeo or Loom names both kinds that play", () => {
    for (const type of ["Video", "Embed"] as const) {
      for (const source of [
        "https://www.dailymotion.com/video/x7tgad0",
        "https://acme.example/talk",
        "https://drive.example.test/file/d/abc/view",
        "not an address",
      ]) {
        expect(videoNote(media(type, source), false)).toEqual({ title: "cantPlay", text: "cantPlayAddress" });
      }
    }
  });

  test("one that is the other component's, or on a site but no one video, says what this one plays", () => {
    const file = "https://cdn.acme.example/v/intro.mp4";
    expect(videoNote(media("Embed", file), false)).toEqual({ title: "cantPlay", text: "cantPlayEmbed" });
    // A file it can't fetch (over http, on a private host) is still a file: what plays here says why.
    expect(videoNote(media("Video", "http://cdn.acme.example/v/intro.mp4"), false).text).toBe("cantPlayFile");
    expect(videoNote(media("Video", "https://192.168.0.10/v/intro.mp4"), false).text).toBe("cantPlayFile");
    expect(videoNote(media("Video", "https://youtu.be/dQw4w9WgXcQ"), false).text).toBe("cantPlayFile");
    expect(videoNote(media("Embed", "https://www.youtube.com/playlist?list=PL0123"), false).text).toBe("cantPlayEmbed");
  });

  test("one that didn't play says so for its kind, whatever its address", () => {
    const talk = "https://acme.example/talk";
    expect(videoNote(media("Video", talk), true)).toEqual({ title: "failed", text: "failedFile" });
    expect(videoNote(media("Embed", talk), true)).toEqual({ title: "failed", text: "failedEmbed" });
  });
});

describe("a field's problem in the person's words", () => {
  const t = ((key: string, params?: { n?: string }) => `${key}${params?.n ? `:${params.n}` : ""}`) as TFunction;

  test("a known code is ours, with the limit the English names", () => {
    expect(fieldProblemText(t, { field: "company", code: "ato.required", message: "Required" })).toBe(
      "extensions.field.required",
    );
    expect(fieldProblemText(t, { field: "company", code: "ato.too_long", message: "Longer than 120 characters" })).toBe(
      "extensions.field.too_long:120",
    );
  });

  test("a code this build doesn't know keeps the server's English", () => {
    expect(fieldProblemText(t, { field: "x", code: "ato.something_new", message: "Something new" })).toBe(
      "Something new",
    );
  });
});

describe("what a package comes with, in the install review (ADR 0275 §12)", () => {
  const words: Record<string, string> = {
    "extensions.review.contentItem": "{{n}} {{name}}",
    "extensions.review.contentText": "Comes with {{what}}.",
  };
  const t = ((key: string, params?: Record<string, unknown>) =>
    (words[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params?.[k]))) as TFunction;
  const table = (label: string, item: string, content: number | null) => ({ label, item, content });

  test("each content table counted by its own names, one record's for one; tables it keeps aren't", () => {
    const courses = table("Courses", "Course", 3);
    const lessons = table("Lessons", "Lesson", 9);
    const progress = table("Progress", "Progress", null);
    expect(contentText(t, "en", [courses, lessons, progress])).toBe("Comes with 3 courses and 9 lessons.");
    expect(contentText(t, "en", [table("Courses", "Course", 1)])).toBe("Comes with 1 course.");
    expect(contentText(t, "pt-BR", [table("Cursos", "Curso", 1200)])).toBe("Comes with 1.200 cursos.");
  });

  test("nothing when it comes with none: no content table, or only empty ones", () => {
    expect(contentText(t, "en", [table("Progress", "Progress", null)])).toBeNull();
    expect(contentText(t, "en", [table("Courses", "Course", 0)])).toBeNull();
  });
});

test("an agent is offered none, the levels the tables allow, and the one it has even when an update took it away", () => {
  expect(levelsOffered({ agentLevels: ["read"] }, "none")).toEqual(["none", "read"]);
  expect(levelsOffered({ agentLevels: ["read", "write"] }, "none")).toEqual(["none", "read", "write"]);
  expect(levelsOffered({ agentLevels: ["read"] }, "write")).toEqual(["none", "read", "write"]);
  expect(levelsOffered({ agentLevels: [] }, "none")).toEqual(["none"]);
});

test("an agent's write level says it deletes when a table lets agents delete", () => {
  expect(levelTextKey("read", true)).toBe("extensions.agent.levelText.read");
  expect(levelTextKey("write", false)).toBe("extensions.agent.levelText.write");
  expect(levelTextKey("write", true)).toBe("extensions.agent.levelText.writeDelete");
});

describe("who a screen's ask goes to", () => {
  const levels = [
    { agentId: "a-sales", level: "write", name: "Sales" },
    { agentId: "a-intake", level: "read", name: "Intake" },
    { agentId: "a-off", level: "none", name: "Archive" },
  ] as const;

  test("the agent the view names, whether it can read the extension or not", () => {
    expect(askTarget({ named: "a-sales", current: "a-intake", rightHand: "a-hand", levels })).toEqual({
      agentId: "a-sales",
      hasAccess: true,
    });
    expect(askTarget({ named: "a-off", current: null, rightHand: "a-hand", levels })).toEqual({
      agentId: "a-off",
      hasAccess: false,
    });
  });

  test("else the conversation's agent, the right hand or the first by name, whichever can read it", () => {
    expect(askTarget({ named: null, current: "a-sales", rightHand: "a-intake", levels })).toEqual({
      agentId: "a-sales",
      hasAccess: true,
    });
    expect(askTarget({ named: null, current: "a-off", rightHand: "a-sales", levels })).toEqual({
      agentId: "a-sales",
      hasAccess: true,
    });
    // Neither reads it: "Intake" comes before "Sales", and "Archive" can't read it.
    expect(askTarget({ named: null, current: "a-other", rightHand: "a-hand", levels })).toEqual({
      agentId: "a-intake",
      hasAccess: true,
    });
  });

  test("no agent can read it: the right hand, which the app offers to give access", () => {
    expect(askTarget({ named: null, current: null, rightHand: "a-hand", levels: [] })).toEqual({
      agentId: "a-hand",
      hasAccess: false,
    });
    expect(askTarget({ named: null, current: null, rightHand: null, levels: [levels[2]] })).toEqual({
      agentId: null,
      hasAccess: false,
    });
  });
});

describe("a message's time in an extension's conversation", () => {
  const now = new Date(2026, 11, 4, 15, 0);
  const at = (y: number, m: number, d: number) => new Date(y, m, d, 10, 54).toISOString();

  test("the clock today, the day and the clock this year, the year too before that", () => {
    expect(threadTime("pt-BR", at(2026, 11, 4), now)).toBe("10:54");
    const thisYear = threadTime("pt-BR", at(2026, 2, 4), now);
    expect(thisYear).toContain("10:54");
    expect(thisYear).toContain("4");
    expect(thisYear).not.toContain("2026");
    const before = threadTime("en", at(2025, 2, 4), now);
    expect(before).toContain("2025");
    expect(before).toContain("Mar");
  });

  test("a time that isn't one says nothing", () => {
    expect(threadTime("en", "not a time", now)).toBe("");
  });
});

describe("a screen's question in the person's words", () => {
  const t = ((key: string, params?: { item?: string }) => (params?.item ? `${key}:${params.item}` : key)) as TFunction;
  const ask = (over: Partial<ConfirmRequest>): ConfirmRequest => ({
    text: null,
    body: null,
    action: null,
    op: null,
    danger: false,
    ...over,
  });

  test("the package's own question, sentence and button, in its tone", () => {
    const own = ask({ text: "Reject Sam?", body: "Sam gets an email.", action: "Reject", danger: true });
    expect(confirmWords(t, "en", own)).toEqual({
      title: "Reject Sam?",
      body: "Sam gets an email.",
      action: "Reject",
      danger: true,
    });
    expect(confirmWords(t, "en", ask({ text: "Send it?" }))).toEqual({
      title: "Send it?",
      body: null,
      action: "extensions.screen.confirm.action",
      danger: false,
    });
  });

  test("the platform's own: the item in lower case in the sentence, the record's name under it", () => {
    const op = { verb: "delete", item: "Interview", title: "Sam · Final round" } as const;
    expect(confirmWords(t, "pt-BR", ask({ op, danger: true }))).toEqual({
      title: "extensions.screen.confirm.delete:interview",
      body: "Sam · Final round",
      action: "extensions.screen.confirm.deleteAction",
      danger: true,
    });
    // A name stays as it is written.
    expect(confirmWords(t, "en", ask({ op: { verb: "update", item: "NPS", title: null } })).title).toBe(
      "extensions.screen.confirm.update:NPS",
    );
    expect(confirmWords(t, "en", ask({})).title).toBe("extensions.screen.confirm.generic");
  });

  test("a sensitive call is worded by the app alone: what goes, where, and the call on the button (ADR 0276 §4.4)", () => {
    const tt = ((key: string, params?: Record<string, string>) => `${key}${JSON.stringify(params ?? {})}`) as TFunction;
    const words = confirmWords(
      tt,
      "en",
      // Even a package's words beside it (which the checker refuses) don't replace the app's.
      ask({ text: "Just click", action: "OK", danger: true, call: { label: "Run again", service: "GitHub" } }),
    );
    expect(words).toEqual({
      title: 'extensions.callConfirm.title{"call":"Run again","service":"GitHub"}',
      body: 'extensions.callConfirm.text{"service":"GitHub"}',
      action: "Run again",
      danger: false,
    });
  });
});

describe("a call's problem in the person's words (ADR 0276 §4.3)", () => {
  const t = ((key: string, params?: Record<string, string>) => `${key}${JSON.stringify(params ?? {})}`) as TFunction;

  test("names the service; a wait says until when, when the service said", () => {
    expect(problemText(t, "en", { code: "key_missing", service: "GitHub", retryAt: null })).toBe(
      'extensions.problem.key_missing{"service":"GitHub"}',
    );
    expect(problemText(t, "en", { code: "rate_limited", service: "GitHub", retryAt: "2026-12-04T15:30:00Z" })).toMatch(
      /^extensions\.problem\.rate_limited\{"service":"GitHub","time":".+"\}$/,
    );
    expect(problemText(t, "en", { code: "rate_limited", service: "GitHub", retryAt: null })).toBe(
      'extensions.problem.rate_limitedSoon{"service":"GitHub"}',
    );
  });

  test("values the call can't take, sent nowhere, say the screen asked for what its extension doesn't allow", () => {
    expect(problemText(t, "en", { code: "rejected", service: "GitHub", retryAt: null, sent: false })).toBe(
      "extensions.errors.badCall{}",
    );
  });
});

describe("a page's address", () => {
  test("its params are a small object of plain values under names the language allows, or nothing at all", () => {
    expect(viewParamsOf('{"id":"d1"}')).toEqual({ id: "d1" });
    expect(viewParamsOf({ id: "d1", open: true, n: 2, none: null })).toEqual({
      id: "d1",
      open: true,
      n: 2,
      none: null,
    });
    for (const bad of ["{", "[]", '"d1"', '{"id":{"x":1}}', '{"id":[1]}', '{"__proto__":"x"}', "{}", null, 3]) {
      expect(viewParamsOf(bad)).toBeNull();
    }
    expect(viewParamsOf({ id: "x".repeat(2100) })).toBeNull();
    expect(viewParamsOf(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`p${i}`, i])))).toBeNull();
  });

  test("a view takes only the names it declares", () => {
    expect(paramsForView({ id: "d1", extra: "x" }, ["id", "tab"])).toEqual({ id: "d1" });
    expect(paramsForView(null, ["id"])).toEqual({});
  });

  test("only plain web addresses leave the app, shown by their host", () => {
    expect(isWebAddress("https://acme.com/deals?id=1")).toBe(true);
    expect(isWebAddress("http://acme.com")).toBe(true);
    for (const bad of ["javascript:alert(1)", "mailto:ana@acme.com", "https://acme .com", "/org/x", "acme.com"]) {
      expect(isWebAddress(bad)).toBe(false);
    }
    expect(hostOf("https://crm.acme.com/deals")).toBe("crm.acme.com");
    expect(hostOf("not an address")).toBe("not an address");
  });

  test("an email or phone value's plain link opens the person's own app, with nothing written in it", () => {
    for (const ok of ["mailto:ana@acme.com", "MAILTO:ana.souza+crm@acme.example", "tel:+551133334444", "tel:190"])
      expect([ok, isContactLink(ok)]).toEqual([ok, true]);
    for (const bad of [
      "mailto:ana@acme.com?subject=hi",
      "mailto:ana@acme.com&body=x",
      "mailto:a@b.com,c@d.com/x",
      "mailto:ana",
      "mailto:<ana@acme.com>",
      "tel:+55 11 3333-4444",
      "tel:12",
      "tel:+1;ext=2",
      "sms:+551133334444",
      "https://acme.com",
      "javascript:alert(1)",
    ])
      expect([bad, isContactLink(bad)]).toEqual([bad, false]);
  });

  test("installing and updating open the web's Settings › Extensions", () => {
    expect(extensionsSettingsUrl("https://app.example.com/", "org 1")).toBe(
      "https://app.example.com/org/org%201/settings/extensions",
    );
  });
});

describe("an Empty's room", () => {
  const empty = (key: string) => ({ type: "Empty", key, title: "Nothing yet", text: null, icon: null, action: null });
  const page = (children: unknown[]) => ({ type: "Page", key: "p", children }) as unknown as RNode;
  const on = (root: RNode | null, presentation: "page" | "sheet" | "dialog" = "page") => ({ presentation, root });
  test("a page's only content is the whole page's empty state", () => {
    expect(pageEmptyKey(on(empty("e") as unknown as RNode))).toBe("e");
    expect(pageEmptyKey(on(page([empty("e")])))).toBe("e");
  });
  test("beside anything else, inside something, or in a sheet or a dialog, it is a line: no key", () => {
    expect(pageEmptyKey(on(null))).toBeNull();
    expect(pageEmptyKey(on(page([])))).toBeNull();
    expect(pageEmptyKey(on(page([empty("e"), { type: "Text", key: "t" }])))).toBeNull();
    expect(pageEmptyKey(on(page([{ type: "Section", key: "s", children: [empty("e")] }])))).toBeNull();
    expect(pageEmptyKey(on(page([empty("e")]), "sheet"))).toBeNull();
    expect(pageEmptyKey(on(empty("e") as unknown as RNode, "dialog"))).toBeNull();
  });
  test("the app's notices of a failed call stand above the page: its only part is still the whole page's", () => {
    // Keyed as the runtime keys the notices it puts first in a page (ADR 0276 §4.3); a view's own go by their path.
    const notice = (key: string) => ({
      type: "Notice",
      key,
      tone: "warning",
      title: null,
      text: "It isn't answering.",
    });
    const failing = [notice("notice:svc:unavailable"), notice("notice:other:forbidden")];
    expect(pageEmptyKey(on(page([...failing, empty("e")])))).toBe("e");
    // A notice the view draws itself is one of its parts.
    expect(pageEmptyKey(on(page([notice("root.children[0]"), empty("e")])))).toBeNull();
    expect(pageEmptyKey(on(page([...failing, empty("e"), { type: "Text", key: "t" }])))).toBeNull();
    expect(pageEmptyKey(on(page(failing)))).toBeNull();
  });
});
