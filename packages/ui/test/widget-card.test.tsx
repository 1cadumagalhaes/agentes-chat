import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import {
  ditherTile,
  formatWidgetNumber,
  formatWithUnit,
  WidgetBody,
  WidgetCard,
  WidgetGlyph,
  widgetTileVars,
  widgetTones,
} from "../src";
import { chartBlockToWidgetSpec, WIDGET_KINDS, type WidgetSpec } from "../src/widgets/spec";

afterEach(() => cleanup());

/** Runs `fn` with every element `width` points wide (happy-dom lays nothing out), so the charts draw. */
function withWidth<T>(width: number, fn: () => T): T {
  const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  try {
    return fn();
  } finally {
    if (was) Object.defineProperty(HTMLElement.prototype, "clientWidth", was);
    else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  }
}

const tipOf = (root: ParentNode) => {
  const tip = root.querySelector(".chart-tip");
  return tip?.getAttribute("data-on") === "true" ? tip.textContent : null;
};

const card = (spec: WidgetSpec | null, over: Partial<Parameters<typeof WidgetCard>[0]> = {}) =>
  render(
    <WidgetCard
      title="Vendas hoje"
      spec={spec}
      status="ok"
      color="amber"
      size={{ w: 2, h: 1 }}
      locale="pt-BR"
      agent={{ face: <span className="face">T</span>, name: "Theo" }}
      when="há 12 min"
      working={{ building: "montando…", updating: "atualizando…" }}
      words={WORDS}
      {...over}
    />,
  );

const WORDS = { went: (pct: string) => `${pct} seguiram`, fewer: "menos", more: "mais" };

describe("the widget's numbers (ADR 0135)", () => {
  test("in the reader's language: grouped, fractions only for small numbers, the unit where the chat puts it", () => {
    expect(formatWidgetNumber(18420, "pt-BR")).toBe("18.420");
    expect(formatWidgetNumber(18420, "en")).toBe("18,420");
    expect(formatWidgetNumber(3.94, "pt-BR")).toBe("3,94");
    expect(formatWidgetNumber(31.26, "en")).toBe("31.3");
    expect(formatWithUnit(41, "R$", "pt-BR")).toBe("R$ 41");
    expect(formatWithUnit(41, "%", "en")).toBe("41%");
    expect(formatWithUnit(120, "ms", "en")).toBe("120 ms");
    expect(formatWithUnit(7, undefined, "en")).toBe("7");
  });
});

describe("a widget's body, by kind", () => {
  test("a number: its prefix, the value in the app's bold tabular style, how it moved on its own line, the trend; the note in the foot", () => {
    const { container } = card({
      kind: "kpi",
      value: 18420,
      prefix: "R$",
      delta: { text: "+12%", up: true },
      note: "vs. ontem até agora",
      spark: [2, 3, 5, 4, 7],
    });
    const num = container.querySelector(".wk-num");
    expect(num?.textContent).toBe("R$18.420");
    expect(num?.querySelector(".wk-num__pre")?.textContent).toBe("R$");
    expect(container.querySelector(".wk-up")?.textContent).toBe("+12%");
    expect(container.querySelector(".wk-delta")?.textContent).toBe("+12%");
    expect(container.querySelector(".wg__body")?.textContent).not.toContain("vs. ontem");
    expect(container.querySelector(".wg__line")?.textContent).toBe("Theo vs. ontem até agora");
    expect(container.querySelector(".wk-spark")).toBeTruthy();
    // Down is the attention tone, whatever the sign says.
    cleanup();
    const down = card({ kind: "kpi", value: 4, suffix: "abertos", delta: { text: "+2", up: false } });
    expect(down.container.querySelector(".wk-down")?.textContent).toBe("+2");
    expect(down.container.querySelector(".wk-num__suf")?.textContent).toBe("abertos");
    expect(down.container.querySelector(".wk-num__mark")).toBeNull();
    // A unit that is a mark is raised to the digits' middle; a word, a currency or a percent stays on the baseline.
    cleanup();
    const stars = card({ kind: "kpi", value: 1349, suffix: "★" });
    expect(stars.container.querySelector(".wk-num__suf")?.className).toBe("wk-num__suf wk-num__mark");
    cleanup();
    expect(card({ kind: "kpi", value: 5, prefix: "$" }).container.querySelector(".wk-num__mark")).toBeNull();
  });

  test("a number's trend takes the card's free height; its dither is cut on the curve; its last point ringed", () => {
    const { container } = withWidth(300, () => card({ kind: "kpi", value: 7, spark: [1, 3, 2, 5] }));
    const spark = container.querySelector(".wg__bleed .wk-spark") as HTMLElement;
    // As tall as its room (the card's free height), 56 at least: no height of its own.
    expect(spark.style.minHeight).toBe("56px");
    expect(spark.style.height).toBe("");
    // The dither starts in the line's own cell and its canvas is cut on the curve, level out to the card's sides.
    const clip = spark.querySelector(".ac-dline__area")?.getAttribute("style") ?? "";
    expect(clip).toContain("clip-path");
    expect(clip).toContain("path(");
    expect(clip).toContain("M0,");
    expect(clip).toContain("L300,56 L0,56 Z");
    // The last point's square stands out of the line in a ring of the card's color.
    expect(spark.querySelector("svg rect.ac-dline__on")).toBeTruthy();
  });

  test("a number's trend runs edge to edge over the agent's foot", () => {
    const { container } = card({ kind: "kpi", value: 7, spark: [1, 3, 2, 5] });
    const article = container.querySelector("article") as HTMLElement;
    expect(article.getAttribute("data-kind")).toBe("kpi");
    // Not in the padded body: its own strip, right before the foot, which closes every card.
    expect(article.querySelector(".wg__body .wk-spark")).toBeNull();
    const bleed = article.querySelector(".wg__bleed");
    expect(bleed?.querySelector(".wk-spark")).toBeTruthy();
    expect(bleed?.nextElementSibling?.classList.contains("wg__say")).toBe(true);
    expect(article.lastElementChild?.classList.contains("wg__foot")).toBe(true);
    // Alone (the chat's own renderers), the body still draws it.
    cleanup();
    const alone = render(
      <WidgetBody
        spec={{ kind: "kpi", value: 7, spark: [1, 3, 2, 5] }}
        status="ok"
        color="sky"
        size={{ w: 1, h: 1 }}
        locale="en"
      />,
    );
    expect(alone.container.querySelector(".wk-spark")).toBeTruthy();
    // A number without a trend has no strip.
    cleanup();
    expect(card({ kind: "kpi", value: 7 }).container.querySelector(".wg__bleed")).toBeNull();
  });

  test("bars read only their numbers; the unit is one quiet word above them and the note in the agent's foot", () => {
    const { container } = card({
      kind: "bars",
      labels: ["Theo", "Atlas", "Ada"],
      values: [48, 1240, 0],
      unit: "rodadas por dia",
      note: "Ada não tem rotina, mas carrega 35 issues abertas.",
    });
    expect(container.querySelector(".wk-cap")?.textContent).toBe("rodadas por dia");
    expect([...container.querySelectorAll(".wk-bar__v")].map((v) => v.textContent)).toEqual(["48", "1.240", "0"]);
    expect(container.querySelector(".wk-note")).toBeNull();
    const line = container.querySelector(".wg__line");
    expect(line?.textContent).toBe("Theo Ada não tem rotina, mas carrega 35 issues abertas.");
    // Ended in "…" when the card is too narrow: the whole sentence on hover.
    expect(line?.getAttribute("title")).toBe("Ada não tem rotina, mas carrega 35 issues abertas.");
    // A preview (the body alone) keeps it as a caption under the chart.
    cleanup();
    const alone = render(
      <WidgetBody
        spec={{ kind: "bars", labels: ["A"], values: [1], note: "Só um." }}
        status="ok"
        color="sky"
        size={{ w: 2, h: 1 }}
        locale="pt-BR"
      />,
    );
    expect(alone.container.querySelector(".wk-note")?.textContent).toBe("Só um.");
    // The unit still reads in each bar's tip.
    cleanup();
    const tipped = withWidth(300, () =>
      card({ kind: "bars", labels: ["Theo", "Atlas"], values: [48, 1240], unit: "rodadas por dia" }),
    );
    fireEvent.pointerMove(tipped.container.querySelector(".wk-bars") as HTMLElement, { clientX: 10 });
    expect(tipOf(tipped.container)).toBe("Theo: 48 rodadas por dia");
  });

  test("the head: the title and when its data was read; the foot: the agent's face, its name and what it says", () => {
    const { container } = card({ kind: "kpi", value: 1, note: "Estável desde as 13h." });
    const head = container.querySelector(".wg__head");
    expect(head?.querySelector(".wg__title")?.textContent).toBe("Vendas hoje");
    expect(head?.querySelector(".wg__time")?.textContent).toBe("há 12 min");
    expect(head?.querySelector(".face")).toBeNull();
    const foot = container.querySelector(".wg__say");
    expect(foot?.querySelector(".wg__sayface .face")?.textContent).toBe("T");
    expect(foot?.querySelector(".wg__line b")?.textContent).toBe("Theo");
    expect(foot?.querySelector(".wg__line")?.textContent).toBe("Theo Estável desde as 13h.");
    // Without a note the foot still says who keeps it.
    cleanup();
    expect(card({ kind: "kpi", value: 1 }).container.querySelector(".wg__line")?.textContent).toBe("Theo");
  });

  test("a goal: its share, the track filled that far, its line; its note in the foot", () => {
    const { container } = card({ kind: "goal", pct: 62, line: "R$ 248 mil de R$ 400 mil", note: "Bate no dia 27." });
    expect(container.querySelector(".wk-num")?.textContent).toBe("62%");
    expect((container.querySelector(".wk-goal__fill") as HTMLElement).style.width).toBe("62%");
    expect(container.querySelector(".wk-sub")?.textContent).toBe("R$ 248 mil de R$ 400 mil");
    expect(container.querySelector(".wg__line")?.textContent).toBe("Theo Bate no dia 27.");
  });

  test("bars: one per label with its value, the alert's bar called out, the tallest full height", () => {
    const { container } = card({
      kind: "bars",
      labels: ["Novos", "Separando", "Enviados", "Atrasados"],
      values: [14, 9, 31, 2],
      alertIndex: 3,
    });
    const bars = [...container.querySelectorAll(".wk-bar")];
    expect(bars.map((b) => b.querySelector(".wk-bar__v")?.textContent)).toEqual(["14", "9", "31", "2"]);
    expect(bars[3]?.hasAttribute("data-alert")).toBe(true);
    expect((bars[2]?.querySelector(".wk-bar__b") as HTMLElement | null)?.style.height).toBe("100%");
    expect([...container.querySelectorAll(".wk-axis span")].map((s) => s.textContent)).toEqual([
      "Novos",
      "Separando",
      "Enviados",
      "Atrasados",
    ]);
  });

  test("a line: the dither line and its labels; its note in the foot", () => {
    const { container } = card({
      kind: "line",
      labels: ["qua", "qui", "sex", "sáb", "dom", "seg", "ter"],
      values: [6.1, 5.8, 6.4, 4.9, 4.2, 4.4, 3.9],
      note: "3,9 min no último · −36%",
    });
    expect(container.querySelector(".wk-line")).toBeTruthy();
    expect(container.querySelectorAll(".wk-axis span")).toHaveLength(7);
    expect(container.querySelector(".wg__line")?.textContent).toBe("Theo 3,9 min no último · −36%");
  });

  test("a list: each row with its word, in its tone; a summary: its sentences", () => {
    const list = card({
      kind: "list",
      rows: [
        { text: "PR #212 · frete", meta: "falhou", tone: "warn" },
        { text: "PR #210 · login", meta: "aprovado", tone: "ok" },
        { text: "PR #208 · busca" },
      ],
    });
    const rows = [...list.container.querySelectorAll(".wk-list li")];
    expect(rows.map((r) => r.querySelector(".wk-list__t")?.textContent)).toEqual([
      "PR #212 · frete",
      "PR #210 · login",
      "PR #208 · busca",
    ]);
    expect(rows[0]?.querySelector(".wk-list__s")?.getAttribute("data-tone")).toBe("warn");
    expect(rows[2]?.querySelector(".wk-list__s")).toBeNull();
    cleanup();
    const text = card({ kind: "text", items: ["A Loja Norte baixou o frete.", "Nenhuma mudança de preço."] });
    expect([...text.container.querySelectorAll(".wk-text li")].map((li) => li.textContent)).toEqual([
      "A Loja Norte baixou o frete.",
      "Nenhuma mudança de preço.",
    ]);
  });

  test("a pinned chat chart reads the same as the widget it became", () => {
    const read = chartBlockToWidgetSpec(
      JSON.stringify({
        type: "bar",
        title: "Pedidos por canal",
        labels: ["Site", "App"],
        series: [{ values: [41, 26] }],
      }),
    );
    if (!read) throw new Error("not a chart");
    const { container } = render(
      <WidgetBody spec={read.spec} status="ok" color="sky" size={{ w: 2, h: 1 }} locale="pt-BR" />,
    );
    expect([...container.querySelectorAll(".wk-bar__v")].map((v) => v.textContent)).toEqual(["41", "26"]);
  });
});

describe("the newer kinds (ADR 0135 §21)", () => {
  test("stats: each number with its name, its prefix, its move and its trend", () => {
    const { container } = card({
      kind: "stats",
      items: [
        { label: "Visitantes", value: 5295, delta: { text: "−50,5%", up: false }, spark: [9, 7, 5] },
        { label: "Receita", value: 1800, prefix: "R$", delta: { text: "+3%", up: true } },
      ],
      note: "A campanha acabou dia 22.",
    });
    const stats = [...container.querySelectorAll(".wk-stat")];
    expect(stats.map((x) => x.querySelector(".wk-stat__l")?.textContent)).toEqual(["Visitantes", "Receita"]);
    expect(stats.map((x) => x.querySelector(".wk-stat__v")?.textContent)).toEqual(["5.295", "R$1.800"]);
    expect(stats[0]?.querySelector(".wk-down")?.textContent).toBe("−50,5%");
    expect(stats[1]?.querySelector(".wk-up")?.textContent).toBe("+3%");
    expect(stats[0]?.querySelector(".wk-stat__spark")).toBeTruthy();
    expect(stats[1]?.querySelector(".wk-stat__spark")).toBeNull();
    expect((container.querySelector(".wk-stats") as HTMLElement).style.getPropertyValue("--n")).toBe("2");
    expect(container.querySelector(".wg__line")?.textContent).toBe("Theo A campanha acabou dia 22.");
  });

  test("rank: name, bar, move and number in their columns; the biggest bar full, the unit once", () => {
    const { container } = card({
      kind: "rank",
      rows: [
        { label: "Direto", value: 7867 },
        { label: "YouTube", value: 506, delta: { text: "+18%", up: true } },
        { label: "Instagram", value: 0 },
      ],
      unit: "sessões",
    });
    expect(container.querySelector(".wk-rank__unit")?.textContent).toBe("sessões");
    const rows = [...container.querySelectorAll(".wk-rank li")];
    expect(rows.map((r) => r.querySelector(".wk-rank__v")?.textContent)).toEqual(["7.867", "506", "0"]);
    expect(rows.map((r) => r.children.length)).toEqual([4, 4, 4]);
    const width = (i: number) => (rows[i]?.querySelector(".wk-rank__bar > span") as HTMLElement | null)?.style.width;
    expect(width(0)).toBe("100%");
    // A row that has nothing still shows a sliver, never nothing.
    expect(width(2)).toBe("1.2%");
    expect(rows[1]?.querySelector(".wk-rank__d .wk-up")?.textContent).toBe("+18%");
    cleanup();
    // No row moved: no moves' column, so no empty one between a bar and its number.
    const still = card({
      kind: "rank",
      rows: [
        { label: "Direto", value: 7867 },
        { label: "YouTube", value: 506 },
      ],
    });
    expect(still.container.querySelector(".wk-rank ol")?.hasAttribute("data-moves")).toBe(false);
    expect([...still.container.querySelectorAll(".wk-rank li")].map((r) => r.children.length)).toEqual([3, 3]);
  });

  test("days: a column per week from Monday, a cell per day, the last one outlined, months and the key in words", () => {
    // Wednesday 2026-12-02 and the 9 days before it: Monday 23 Nov to Wednesday 2 Dec.
    const { container } = card({
      kind: "days",
      end: "2026-12-02",
      values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    });
    const cells = [...container.querySelectorAll(".wk-days__c")];
    // Monday first: no empty cell before the first day, two weeks.
    expect(cells).toHaveLength(10);
    expect((container.querySelector(".wk-days") as HTMLElement).style.getPropertyValue("--weeks")).toBe("2");
    expect(cells[0]?.getAttribute("data-l")).toBe("-1");
    expect(cells[9]?.getAttribute("data-l")).toBe("0");
    expect(cells[9]?.hasAttribute("data-today")).toBe(true);
    // A month is named over its first week (its Monday in its first seven days) and over the first column.
    expect([...container.querySelectorAll(".wk-days__months span")].map((m) => m.textContent)).toEqual(["nov"]);
    expect(container.querySelectorAll(".wk-days__wd")).toHaveLength(4);
    expect(container.querySelector(".wk-days__key")?.textContent).toBe("menosmais");
  });

  test("status: a row per service, its checks as ticks, its state in words; one grid for all rows", () => {
    const { container } = card({
      kind: "status",
      rows: [
        { label: "API", state: "ok", value: "99,98%", checks: [1, 1, 1] },
        { label: "Fila de e-mails", state: "warn", value: "lenta há 40 min", checks: [1, 0.5, 0] },
      ],
    });
    const rows = [...container.querySelectorAll(".wk-status li")];
    expect(rows.map((r) => r.getAttribute("data-state"))).toEqual(["ok", "warn"]);
    expect(rows.map((r) => r.querySelector(".wk-status__v")?.textContent)).toEqual(["99,98%", "lenta há 40 min"]);
    expect([...(rows[1]?.querySelectorAll(".wk-status__ticks i") ?? [])].map((i) => i.getAttribute("data-c"))).toEqual([
      "ok",
      "slow",
      "down",
    ]);
  });

  test("funnel: each bar the first step's width, the kept part and the part this step lost; the share that went on", () => {
    const { container } = card({
      kind: "funnel",
      steps: [
        { label: "Visitaram", value: 1000 },
        { label: "Criaram conta", value: 120 },
        { label: "Assinaram", value: 60 },
      ],
    });
    const rows = [...container.querySelectorAll(".wk-funnel li")];
    expect(rows.map((r) => r.querySelector(".wk-funnel__v")?.textContent)).toEqual(["1.000", "120", "60"]);
    expect(rows[0]?.querySelector(".wk-funnel__p")).toBeNull();
    expect(rows[1]?.querySelector(".wk-funnel__p")?.textContent).toBe("12% seguiram");
    expect(rows[2]?.querySelector(".wk-funnel__p")?.textContent).toBe("50% seguiram");
    const kept = (i: number) => (rows[i]?.querySelector(".wk-funnel__kept") as HTMLElement | null)?.style.width;
    const lost = (i: number) => (rows[i]?.querySelector(".wk-funnel__lost") as HTMLElement | null)?.style.width;
    expect(kept(0)).toBe("100%");
    expect(lost(0)).toBeUndefined();
    expect(kept(1)).toBe("12%");
    expect(lost(1)).toBe("88%");
    expect(lost(2)).toBe("6%");
  });

  test("share: the bar cut in the parts' sizes, each part in a tone of its own as its key, and each part's share", () => {
    const { container } = card({
      kind: "share",
      parts: [
        { label: "Time", value: 41 },
        { label: "Pessoal", value: 33 },
        { label: "Grátis", value: 26 },
      ],
    });
    const segs = [...container.querySelectorAll(".wk-share__seg")] as HTMLElement[];
    expect(segs.map((x) => x.style.flexGrow)).toEqual(["41", "33", "26"]);
    // No two parts alike: each its own fill and its own outline, the one its key in the legend has.
    expect(new Set(segs.map((x) => x.style.background)).size).toBe(3);
    const outline = (el: Element | null | undefined) => (el as HTMLElement | null)?.style.getPropertyValue("--share-s");
    expect(new Set(segs.map(outline)).size).toBe(3);
    const keys = [...container.querySelectorAll(".wk-share__legend i")];
    expect(keys.map(outline)).toEqual(segs.map(outline));
    expect([...container.querySelectorAll(".wk-share__legend b")].map((b) => b.textContent)).toEqual([
      "41%",
      "33%",
      "26%",
    ]);
  });

  test("nothing is drawn for nothing: a bar of 0, a step nobody reached and a part of nothing say 0 and draw no sliver", () => {
    const bars = card({ kind: "bars", labels: ["Theo", "Ada"], values: [5, 0] });
    const cols = [...bars.container.querySelectorAll(".wk-bar")];
    expect(cols.map((b) => b.querySelector(".wk-bar__v")?.textContent)).toEqual(["5", "0"]);
    expect(cols[0]?.querySelector(".wk-bar__b")).toBeTruthy();
    expect(cols[1]?.querySelector(".wk-bar__b")).toBeNull();
    cleanup();
    const funnel = card({
      kind: "funnel",
      steps: [
        { label: "Visitaram", value: 40 },
        { label: "Assinaram", value: 0 },
      ],
    });
    const rows = [...funnel.container.querySelectorAll(".wk-funnel li")];
    expect(rows[1]?.querySelector(".wk-funnel__v")?.textContent).toBe("0");
    expect(rows[1]?.querySelector(".wk-funnel__kept")).toBeNull();
    expect((rows[1]?.querySelector(".wk-funnel__lost") as HTMLElement | null)?.style.width).toBe("100%");
    cleanup();
    const share = card({
      kind: "share",
      parts: [
        { label: "Time", value: 3 },
        { label: "Pessoal", value: 0 },
        { label: "Grátis", value: 1 },
      ],
    });
    const segs = [...share.container.querySelectorAll(".wk-share__seg")] as HTMLElement[];
    expect(segs.map((x) => x.style.flexGrow)).toEqual(["3", "1"]);
    // The legend still names every part, the empty one at 0%.
    expect([...share.container.querySelectorAll(".wk-share__legend b")].map((b) => b.textContent)).toEqual([
      "75%",
      "0%",
      "25%",
    ]);
  });

  test("a page's line writes each point's number over it; a home card's says the last one under the line", () => {
    const body = (values: number[], pointValues: boolean) => {
      const spec: WidgetSpec = { kind: "line", labels: [], values };
      const size = { w: 2, h: 2 } as const;
      return withWidth(300, () =>
        render(<WidgetBody spec={spec} status="ok" color="sky" size={size} locale="pt-BR" pointValues={pointValues} />),
      );
    };
    const page = body([0, 3, 1200], true);
    const marks = [...page.container.querySelectorAll<HTMLElement>(".ac-dline__mark")];
    expect(marks.map((m) => m.textContent)).toEqual(["0", "3", "1.200"]);
    // Each sits over its point here (`markPlaces` says where), inside the chart's box.
    expect(marks.map((m) => m.getAttribute("data-side"))).toEqual(["above", "above", "above"]);
    for (const m of marks) expect(Number.parseFloat(m.style.left)).toBeGreaterThanOrEqual(0);
    expect(page.container.querySelector(".wk-sub")).toBeNull();
    cleanup();
    const home = body([0, 3, 1200], false);
    expect(home.container.querySelector(".ac-dline__mark")).toBeNull();
    expect(home.container.querySelector(".wk-sub")?.textContent).toBe("1.200");
    cleanup();
    // Too many points to write every number: the highest and the last say theirs.
    const long = body([1, 2, 9, 3, 2, 1, 2, 3, 2, 1, 2, 3, 4, 5], true);
    expect([...long.container.querySelectorAll(".ac-dline__mark")].map((m) => m.textContent)).toEqual(["9", "5"]);
  });
});

describe("a widget's charts answer the pointer, a tap and the keys, as the chat's do", () => {
  test("a number's trend: the point under the pointer, its date and the value with the number's unit", () => {
    const { container } = withWidth(300, () =>
      card({
        kind: "kpi",
        value: 18420,
        prefix: "R$",
        spark: [1200, 1800, 1500, 2100],
        sparkLabels: ["1 nov", "8 nov", "15 nov", "22 nov"],
      }),
    );
    const trend = container.querySelector(".wg__bleed .ac-dline") as HTMLElement;
    expect(trend.getAttribute("aria-label")).toBe("Vendas hoje");
    expect(tipOf(container)).toBeNull();
    fireEvent.pointerMove(trend, { clientX: 105, pointerType: "mouse" });
    expect(tipOf(container)).toBe("8 nov: R$ 1.800");
    // The crosshair and the point's square mark where the reader is.
    expect(trend.querySelector(".chart-line__cursor")?.getAttribute("x1")).toBe("100");
    expect(trend.querySelector(".ac-dline__on")).toBeTruthy();
    fireEvent.pointerLeave(trend, { pointerType: "mouse" });
    expect(tipOf(container)).toBeNull();
    // A tap keeps its point until the chart loses focus.
    fireEvent.pointerDown(trend, { clientX: 290, pointerType: "touch" });
    fireEvent.pointerLeave(trend, { pointerType: "touch" });
    expect(tipOf(container)).toBe("22 nov: R$ 2.100");
    fireEvent.blur(trend);
    expect(tipOf(container)).toBeNull();
  });

  test("with the keyboard: focus shows the last point, the arrows walk the line, Escape hides it", () => {
    const { container } = withWidth(300, () =>
      card({ kind: "kpi", value: 7, suffix: "%", spark: [3, 5, 7], sparkLabels: ["seg", "ter", "qua"] }),
    );
    const trend = container.querySelector(".wg__bleed .ac-dline") as HTMLElement;
    expect(trend.tabIndex).toBe(0);
    fireEvent.focus(trend);
    expect(tipOf(container)).toBe("qua: 7%");
    fireEvent.keyDown(trend, { key: "ArrowLeft" });
    expect(tipOf(container)).toBe("ter: 5%");
    fireEvent.keyDown(trend, { key: "Home" });
    fireEvent.keyDown(trend, { key: "ArrowLeft" });
    expect(tipOf(container)).toBe("seg: 3%");
    // What it says reaches a screen reader too.
    expect(trend.querySelector("[aria-live]")?.textContent).toBe("seg: 3%");
    fireEvent.keyDown(trend, { key: "Escape" });
    expect(tipOf(container)).toBeNull();
    // A trend with no labels says the value alone.
    cleanup();
    const bare = withWidth(300, () => card({ kind: "kpi", value: 7, spark: [3, 5] }));
    fireEvent.focus(bare.container.querySelector(".wg__bleed .ac-dline") as HTMLElement);
    expect(tipOf(bare.container)).toBe("5");
    // A prefix and a suffix both read: a value in thousands never loses its "k".
    cleanup();
    const both = withWidth(300, () =>
      card({ kind: "kpi", value: 45.3, prefix: "$", suffix: "k", spark: [41.5, 45.3] }),
    );
    fireEvent.focus(both.container.querySelector(".wg__bleed .ac-dline") as HTMLElement);
    expect(tipOf(both.container)).toBe("$ 45,3 k");
  });

  test("a line: the label and the value with its unit", () => {
    const { container } = withWidth(300, () =>
      card({ kind: "line", labels: ["qua", "qui", "sex"], values: [6.1, 5.8, 6.4], unit: "min" }),
    );
    const line = container.querySelector(".wk-line") as HTMLElement;
    fireEvent.pointerMove(line, { clientX: 150, pointerType: "mouse" });
    expect(tipOf(container)).toBe("qui: 5,8 min");
  });

  test("bars: the one under the pointer stays, the others dim; the arrows walk them", () => {
    const { container } = withWidth(300, () =>
      card({ kind: "bars", labels: ["Novos", "Separando", "Enviados"], values: [14, 9, 31] }),
    );
    const bars = container.querySelector(".wk-bars") as HTMLElement;
    fireEvent.pointerMove(bars, { clientX: 250, pointerType: "mouse" });
    expect(tipOf(container)).toBe("Enviados: 31");
    expect([...container.querySelectorAll(".wk-bar")].map((b) => b.hasAttribute("data-dim"))).toEqual([
      true,
      true,
      false,
    ]);
    fireEvent.keyDown(bars, { key: "ArrowLeft" });
    expect(tipOf(container)).toBe("Separando: 9");
  });
});

describe("a widget's states", () => {
  test("being built: the agent's dither wave alone; the foot says it, beside the face it was given (in its aura)", () => {
    const { container, getByRole } = card(null, { status: "building" });
    expect(container.querySelector(".wk-build__dither")).toBeTruthy();
    expect(container.querySelector(".wk-build p")).toBeNull();
    const article = getByRole("article", { name: "Vendas hoje" });
    expect(article.getAttribute("data-state")).toBe("building");
    expect(article.getAttribute("aria-busy")).toBe("true");
    const foot = getByRole("status");
    expect(foot.querySelector(".wg__line")?.textContent).toBe("Theo montando…");
    expect(foot.querySelector(".wg__sayface > .face")).toBeTruthy();
    // No time yet, and what the agent is doing when it is known.
    expect(container.querySelector(".wg__time")).toBeNull();
    cleanup();
    const step = card(null, { status: "building", step: "lendo o Stripe" }).getByRole("status");
    expect(step.querySelector(".wg__line")?.textContent).toBe("Theo lendo o Stripe");
  });

  test("updating keeps the last data readable; failed keeps it, greyed; new data flashes once", async () => {
    const spec: WidgetSpec = { kind: "kpi", value: 100, note: "Estável." };
    const view = card(spec, { status: "updating", step: "lendo o GitHub" });
    const article = view.getByRole("article", { name: "Vendas hoje" });
    expect(article.getAttribute("data-state")).toBe("updating");
    expect(article.querySelector(".wg__sweep")).toBeNull();
    expect(article.querySelector(".wk-num")?.textContent).toBe("100");
    expect(view.getByRole("status").querySelector(".wg__line")?.textContent).toBe("Theo lendo o GitHub");
    view.rerender(
      <WidgetCard
        title="Vendas hoje"
        spec={{ kind: "kpi", value: 140 }}
        status="ok"
        color="amber"
        size={{ w: 2, h: 1 }}
        locale="pt-BR"
        agent={{ face: <span>T</span>, name: "Theo" }}
      />,
    );
    await act(async () => {});
    expect(article.querySelector(".wg__body")?.classList.contains("wg__flash")).toBe(true);
    expect(article.querySelector(".wk-num")?.getAttribute("data-value")).toBe("140");
    view.rerender(
      <WidgetCard
        title="Vendas hoje"
        spec={{ kind: "kpi", value: 140 }}
        status="failed"
        color="amber"
        size={{ w: 2, h: 1 }}
        locale="pt-BR"
        agent={{ face: <span>T</span>, name: "Theo" }}
        footer={<span className="wg__warn">Não atualizou</span>}
      />,
    );
    expect(article.getAttribute("data-state")).toBe("failed");
    expect(article.querySelector(".wk-num")).toBeTruthy();
    // Its foot says why in place of the agent's line.
    expect(article.querySelector(".wg__foot--note")?.textContent).toBe("Não atualizou");
    expect(article.querySelector(".wg__say")).toBeNull();
  });

  test("under a mouse the agent peeks over the card's top edge (drawn from the first time, then risen)", async () => {
    const { container } = card({ kind: "kpi", value: 1 });
    const article = container.querySelector("article") as HTMLElement;
    expect(container.querySelector(".wg__peek")).toBeNull();
    fireEvent.pointerEnter(article, { pointerType: "touch" });
    expect(container.querySelector(".wg__peek")).toBeNull();
    fireEvent.pointerEnter(article, { pointerType: "mouse" });
    expect(container.querySelector(".wg__peek .face")).toBeTruthy();
    await act(() => new Promise((r) => setTimeout(r, 40)));
    expect(article.hasAttribute("data-peek")).toBe(true);
  });

  test("its title opens it; its actions sit in the head", () => {
    let opened = 0;
    const view = card(
      { kind: "kpi", value: 1 },
      { onOpen: () => opened++, actions: <button type="button">Mais</button> },
    );
    fireEvent.click(view.getByRole("button", { name: "Vendas hoje" }));
    expect(opened).toBe(1);
    expect(view.container.querySelector(".wg__acts")?.textContent).toBe("Mais");
  });
});

describe("Organize on a widget", () => {
  test("the size, remove and the grip take the actions' place; the grip's arrows move it", () => {
    const calls: string[] = [];
    const view = card(
      { kind: "kpi", value: 1 },
      {
        actions: <button type="button">Mais</button>,
        organize: {
          sizeLabel: "Tamanho",
          sizeText: "M",
          removeLabel: "Tirar do Início",
          dragLabel: "Arraste para mover",
          onSize: () => calls.push("size"),
          onRemove: () => calls.push("remove"),
          onMove: (d) => calls.push(`move ${d}`),
        },
      },
    );
    expect(view.queryByRole("button", { name: "Mais" })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Tamanho: M" }));
    fireEvent.click(view.getByRole("button", { name: "Tirar do Início" }));
    const grip = view.getByRole("button", { name: "Arraste para mover" });
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    fireEvent.keyDown(grip, { key: "ArrowUp" });
    fireEvent.keyDown(grip, { key: "a" });
    expect(calls).toEqual(["size", "remove", "move 1", "move -1"]);
    // The title doesn't open while organizing.
    expect(view.queryByRole("button", { name: "Vendas hoje" })).toBeNull();
  });
});

describe("the agent's tones", () => {
  test("the stroke deep on a light page and light on a dark one; the fill a 2px Bayer tile", () => {
    const light = widgetTones("amber", false);
    const dark = widgetTones("amber", true);
    expect(light.stroke).not.toBe(dark.stroke);
    const vars = widgetTileVars("amber", false) as unknown as Record<string, string>;
    expect(vars["--wg-s"]).toBe(light.stroke);
    expect(vars["--wg-f"]).toBe(light.fill);
    expect(vars["--wg-tile"]).toBe(ditherTile(light.fill));
    const svg = decodeURIComponent(vars["--wg-tile"] ?? "");
    expect(svg).toContain('width="8" height="8"');
    expect(svg).toContain('width="2" height="2"');
    // Cached: the same string for the same tone.
    expect(ditherTile(light.fill)).toBe(vars["--wg-tile"] as string);
  });

  test("each format has its glyph, decorative", () => {
    for (const kind of ["auto", ...WIDGET_KINDS] as const) {
      const { container } = render(<WidgetGlyph kind={kind} size={28} />);
      const svg = container.querySelector("svg");
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
      expect(svg?.children.length).toBeGreaterThan(0);
      cleanup();
    }
  });
});
