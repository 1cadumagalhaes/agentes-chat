import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type AgentRunRequest, answerShape, type TableSpec } from "@agenteschat/ato";
import {
  type AgentRunEvent,
  type AgentRunHandle,
  type AgentRunState,
  agentRunActions,
  agentRunPick,
  agentRunReducer,
  agentRunState,
  agentRunSteps,
  type ExtensionAgentRun,
} from "@agenteschat/client";
import { resources } from "@agenteschat/i18n";
import i18next from "i18next";
import { eventLineOf } from "../../src/features/chat/logic";
import {
  closeRun,
  closeRunsOf,
  heldRun,
  holdRun,
  resumeGranted,
  startGranting,
} from "../../src/features/extensions/agent-run-store";
import {
  agentRunGuard,
  agentRunHref,
  agentRunSheetButtons,
  askCandidates,
  grantHref,
  typedStep,
} from "../../src/features/extensions/logic";

/** An agent working in place on an extension's screen, on the phone (ADR 0275): what decides without drawing. */

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");
const app = (path: string) => readFileSync(join(import.meta.dir, "../../app", path), "utf8");
/** A function's source in `code`, up to its closing brace. */
const fn = (code: string, name: string) => {
  const at = code.indexOf(`function ${name}(`);
  return at < 0 ? "" : code.slice(at, code.indexOf("\n}\n", at));
};

/** Every promise already under way has run its course (the store reads who takes the work again, then starts it). */
const settled = () => new Promise<void>((done) => setTimeout(done, 0));

/** A handle as the shared client makes it, counting what the sheet and the store ask of it. */
function fakeHandle() {
  const calls = { dispose: 0, begin: [] as string[] };
  const handle = {
    state: () => agentRunState("ag"),
    subscribe: () => () => undefined,
    begin: (agentId: string) => calls.begin.push(agentId),
    edit: () => undefined,
    apply: async () => ({ ok: false }),
    stop: async () => undefined,
    retry: async () => undefined,
    continueInChat: async () => ({ channelId: "c1", draft: null }),
    dispose: () => {
      calls.dispose += 1;
    },
  } as unknown as AgentRunHandle;
  return { handle, calls };
}

const EXTENSION = { id: "e1", name: "Suporte", agentLevels: ["read" as const] };

function hold(owner = "s1", repick = async () => ({ agentId: "a-hand" })) {
  const { handle, calls } = fakeHandle();
  const settle = mock((_applied: boolean) => undefined);
  const key = holdRun({ owner, extension: EXTENSION, handle, request: {} as AgentRunRequest, repick, settle });
  return { key, calls, settle };
}

describe("the work in memory, by a key the sheet's address carries", () => {
  test("each request its own key, never its words; a key never held is nothing, and its sheet leaves", () => {
    const a = hold();
    const b = hold();
    expect(a.key).toMatch(/^r\d+$/);
    expect(b.key).not.toBe(a.key);
    expect(heldRun(a.key)?.extension.name).toBe("Suporte");
    expect(heldRun("r999999")).toBeNull();
    expect(agentRunHref(a.key)).toEqual({ pathname: "/extension-agent/[run]", params: { run: a.key } });
    closeRun(a.key, false);
    closeRun(b.key, false);
  });

  test("closing stops the work and tells the screen once whether it was applied", () => {
    const run = hold();
    closeRun(run.key, true);
    expect(run.calls.dispose).toBe(1);
    expect(run.settle.mock.calls).toEqual([[true]]);
    expect(heldRun(run.key)).toBeNull();
    // Closed already (the sheet and its screen both going): nothing more.
    closeRun(run.key, false);
    expect(run.calls.dispose).toBe(1);
    expect(run.settle.mock.calls).toEqual([[true]]);
  });

  test("a screen going closes its own runs, unapplied, and no other screen's", () => {
    const mine = hold("s-mine");
    const other = hold("s-other");
    closeRunsOf("s-mine");
    expect(heldRun(mine.key)).toBeNull();
    expect(mine.settle.mock.calls).toEqual([[false]]);
    expect(mine.calls.dispose).toBe(1);
    expect(heldRun(other.key)).not.toBeNull();
    closeRun(other.key, false);
  });

  test("Give access holds the work while the agents screen shows; when it goes, the work starts with who reads now", async () => {
    const run = hold("s1", async () => ({ agentId: "a-hand" }));
    startGranting(run.key, "a-hand");
    expect(heldRun(run.key)?.granting).toEqual({ agentId: "a-hand" });
    const back = resumeGranted(run.key);
    expect(back?.key).toBe(run.key);
    expect(back?.granting).toBeNull();
    await settled();
    expect(run.calls.begin).toEqual(["a-hand"]);
    // Not waiting any more: a second screen going starts nothing.
    expect(resumeGranted(run.key)).toBeNull();
    closeRun(run.key, false);
  });

  test("still nobody to take it, or closed meanwhile: it doesn't start, and says why in its sheet as before", async () => {
    const still = hold("s1", async () => ({ agentId: null, blocked: { code: "no_agent" as const, agentId: null } }));
    startGranting(still.key, null);
    expect(resumeGranted(still.key)).not.toBeNull();
    await settled();
    expect(still.calls.begin).toEqual([]);
    closeRun(still.key, false);

    const gone = hold("s1", async () => ({ agentId: "a-hand" }));
    startGranting(gone.key, "a-hand");
    closeRun(gone.key, false);
    expect(resumeGranted(gone.key)).toBeNull();
    await settled();
    expect(gone.calls.begin).toEqual([]);
  });

  test("the agents screen's address names the run by its key, and the agent only when there is one to suggest", () => {
    expect(grantHref("e1", "a-hand")).toEqual({
      pathname: "/settings/extensions/[id]",
      params: { id: "e1", agent: "a-hand" },
    });
    expect(grantHref("e1", "a-hand", "r3")).toEqual({
      pathname: "/settings/extensions/[id]",
      params: { id: "e1", agent: "a-hand", run: "r3" },
    });
    expect(grantHref("e1", null, "r3")).toEqual({
      pathname: "/settings/extensions/[id]",
      params: { id: "e1", run: "r3" },
    });
  });
});

const TABLES: Record<string, TableSpec> = {
  tickets: {
    label: "Tickets",
    item: "Ticket",
    title: "subject",
    fields: {
      subject: { type: "text", label: "Subject" },
      priority: {
        type: "choice",
        label: "Priority",
        options: [
          { id: "normal", label: "Normal" },
          { id: "high", label: "High" },
        ],
      },
    },
  },
};

const ledger = (over: Partial<ExtensionAgentRun> = {}): ExtensionAgentRun => ({
  id: "l1",
  extensionId: "e1",
  agentId: "ag",
  runId: "run1",
  roomId: "room1",
  status: "running",
  code: null,
  answer: null,
  why: null,
  failedText: null,
  current: null,
  continuedChannelId: null,
  createdAt: "2026-12-05T10:00:00.000Z",
  endedAt: null,
  ...over,
});

const shapeOf = (returns: unknown) => {
  const shape = answerShape(returns, TABLES);
  if (!shape) throw new Error("the returns should read");
  return shape;
};

function request(over: Partial<AgentRunRequest> = {}): AgentRunRequest {
  return {
    text: "Draft a reply",
    agent: null,
    record: { table: "tickets", id: "t1" },
    item: "Ticket",
    tables: { tickets: "Chamados", messages: "Mensagens" },
    returns: "text",
    shape: shapeOf("text"),
    fields: [],
    display: (_key, value) => ({ kind: "text", text: String(value) }),
    applyLabel: null,
    apply: null,
    mayApply: false,
    ...over,
  };
}

const reduce = (state: AgentRunState, ...events: AgentRunEvent[]) => events.reduce(agentRunReducer, state);
const working = () => reduce(agentRunState("ag"), { kind: "started", run: ledger(), draft: null });
const answeredText = () =>
  reduce(working(), { kind: "ledger", run: ledger({ status: "answered", answer: "Hi Marta" }), draft: "Hi Marta" });
const can = { talk: true, grant: true };
const buttons = (state: AgentRunState, req: AgentRunRequest, who = can) =>
  agentRunSheetButtons(agentRunActions(state, req, who), {
    ended: state.phase === "failed" || state.phase === "stopped" || state.phase === "blocked",
    copyable: typeof state.draft === "string",
  }).map((b) => (b.primary ? `${b.key}*` : b.key));

describe("the sheet's buttons, wide, the main one first", () => {
  const applies = request({ apply: async () => ({ ok: true }), mayApply: true });

  test("at work, Stop alone and nothing main; on a try again over an answer, the answer's Apply waits beside it", () => {
    expect(buttons(working(), applies)).toEqual(["stop"]);
    const again = reduce(answeredText(), { kind: "retry" });
    expect(buttons(again, applies)).toEqual(["apply*", "stop"]);
  });

  test("answered: the screen's Apply first; a text the screen doesn't apply, Copy first; Continue only who may talk", () => {
    expect(buttons(answeredText(), applies)).toEqual(["apply*", "retry", "continue"]);
    expect(buttons(answeredText(), request())).toEqual(["copy*", "retry", "continue"]);
    expect(buttons(answeredText(), request(), { talk: false, grant: true })).toEqual(["copy*", "retry"]);
    // The person can't make the screen's change: Apply stays first, unavailable, and the text can be copied.
    expect(buttons(answeredText(), request({ apply: async () => ({ ok: true }), mayApply: false }))).toEqual([
      "apply*",
      "copy",
      "retry",
      "continue",
    ]);
  });

  test("ended without an answer: Try again first, then Continue when the agent said why, then Close", () => {
    const said = reduce(working(), {
      kind: "ledger",
      run: ledger({ status: "failed", code: "agent", failedText: "The ticket has no messages yet." }),
      draft: null,
    });
    expect(buttons(said, request())).toEqual(["retry*", "continue", "close"]);
    const stopped = reduce(working(), { kind: "ledger", run: ledger({ status: "stopped" }), draft: null });
    expect(buttons(stopped, request())).toEqual(["retry*", "close"]);
  });

  test("nobody can take it: Give access first for who may give it; a spent budget, only Close", () => {
    const none = agentRunState(null, { code: "no_agent", agentId: "a-hand" });
    expect(buttons(none, request())).toEqual(["grant*", "close"]);
    expect(buttons(none, request(), { talk: true, grant: false })).toEqual(["close"]);
    expect(buttons(agentRunState("ag", { code: "budget", agentId: "ag" }), request())).toEqual(["close"]);
  });
});

describe("a pull down on the sheet", () => {
  test("asks first while the agent works, or when an edited answer or a typed note would be lost", () => {
    expect(agentRunGuard(working(), false)).toBe("working");
    expect(agentRunGuard(agentRunState("ag"), false)).toBe("working");
    expect(agentRunGuard(answeredText(), false)).toBeNull();
    expect(agentRunGuard(answeredText(), true)).toBe("edited");
    expect(agentRunGuard(reduce(answeredText(), { kind: "edit", draft: "Hi Marta," }), false)).toBe("edited");
    expect(agentRunGuard(agentRunState(null, { code: "no_agent", agentId: null }), false)).toBeNull();
  });

  test("keeps it while the answer is applied, which ends in a moment", () => {
    expect(agentRunGuard(reduce(answeredText(), { kind: "applying" }), false)).toBe("busy");
  });
});

describe("the agent's steps on the phone, in plain words (ADR 0275)", () => {
  const words = async (lng: string) => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng, fallbackLng: "en", resources });
    return i18n.t;
  };
  const call = (tool: string, id: string, over: Record<string, unknown> = {}) =>
    ({
      kind: "call",
      id,
      tool,
      connector: "Support",
      said: "Consultou o Support",
      running: false,
      output: [],
      ...over,
    }) as never;

  test("a search reads as the table's own name in the reader's language: no tool, table, operation or connector", async () => {
    const t = await words("pt-BR");
    const names = { tables: { tickets: "Chamados", messages: "Mensagens" }, extension: "Suporte" };
    const steps = agentRunSteps(
      t,
      [call("support_messages_find", "a"), call("support_tickets_find", "b", { running: true })],
      names,
    );
    expect(steps.map((s) => s.text)).toEqual(["Buscou em Mensagens", "Buscando em Chamados…"]);
    const shown = steps.map((s) => s.text).join(" ");
    for (const inside of ["messages", "find", "Support", "Consultou", "support_", "·"])
      expect(shown).not.toContain(inside);
  });

  test("the sheet draws each step's words and nothing else: no tool or marks, the one under way in the text's color", () => {
    const sheet = src("features/extensions/AgentRunSheet.tsx");
    expect(sheet).toContain("agentRunSteps(t, state.work, { tables: request.tables, extension: extension.name })");
    const steps = fn(sheet, "Steps");
    expect(steps).toContain("agentRunStepsView(steps, { folded })");
    expect(steps).toContain('<Text key={step.key} variant="small" tone={step.running ? "ink" : "muted"}>');
    expect(steps).toContain("{step.text}");
    // The only mark is the fold line's chevron, the chat's own.
    expect(steps.match(/<Icon /g)).toHaveLength(1);
    expect(steps).toContain('<Icon name="chev" size={13} color={c.faint} />');
    for (const inside of [".tool", ".said", ".connector", "·", "dot"]) expect(steps).not.toContain(inside);
    // Nothing of the live work reaches the sheet but through the shared words.
    expect(sheet).not.toMatch(/state\.work\.(map|filter|find)/);
  });

  test("the fold line is the chat's: its words stay as it opens, its chevron turns, and each request starts it closed", () => {
    const sheet = src("features/extensions/AgentRunSheet.tsx");
    const steps = fn(sheet, "Steps");
    expect(steps).toContain('accessibilityRole="button"');
    expect(steps).toContain("accessibilityState={{ expanded: open }}");
    expect(steps).toContain('<Text variant="small" tone="ink2">');
    expect(steps).toContain("{agentRunStepsFoldText(t, view.fold)}");
    expect(steps).toContain("<View style={open ? styles.flip : undefined}>");
    expect(steps).not.toContain("<Button");
    // A try again's new request, and the answer, each start with it closed.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the sheet's source
    expect(sheet).toContain('key={`${state.run?.id ?? "new"}:${folded ? "folded" : "working"}`}');
  });

  test("the agent's own words go on from the title, before its steps; an opened request keeps its button under it", () => {
    const sheet = src("features/extensions/AgentRunSheet.tsx");
    const body = fn(sheet, "RunSheet");
    expect(body.indexOf("{head.said}")).toBeGreaterThan(body.indexOf("styles.requestOpen"));
    expect(body.indexOf("{head.said}")).toBeLessThan(body.indexOf("<Steps"));
    expect(sheet).toContain('requestOpen: { alignItems: "flex-start" },');
  });

  test("what the record holds now goes under a value only when it holds one", () => {
    const answer = fn(src("features/extensions/AgentRunSheet.tsx"), "Answer");
    expect(answer).toContain("const now = agentRunNow(current, field.key);");
    expect(answer).toContain("note: now ? <NowLine value={request.display(field.key, now.value)} /> : undefined,");
  });
});

describe("the sheet as a route", () => {
  test("registered beside the extension's dialogs, fitted to its content; its address is the work's key", () => {
    expect(app("(app)/_layout.tsx")).toContain('<Sheet.Screen name="extension-agent/[run]" options={auto} />');
    const route = app("(app)/extension-agent/[run].tsx");
    expect(route).toContain('<AgentRunSheet key={run ?? ""} runKey={run ?? ""} />');
  });

  test("a key it doesn't hold leaves at once; going any way closes the work, unless only to give access", () => {
    const outer = fn(src("features/extensions/AgentRunSheet.tsx"), "AgentRunSheet");
    expect(outer).toContain("if (!run && focused) leave();");
    expect(outer).toContain("if (held && !held.granting) closeRun(runKey, applied.current);");
    // What comes next (the conversation, the agents screen) opens once the sheet is gone, never under it.
    expect(outer).toContain("if (then) setTimeout(then, 0);");
  });

  test("a stray pull asks first through the sheet's own guard; the × and the buttons close it", () => {
    const sheet = src("features/extensions/AgentRunSheet.tsx");
    expect(sheet).toContain('const guard = agentRunGuard(state, note.trim() !== "");');
    expect(sheet).toContain("useRouteSheetGuard(");
    const kit = src("ui/Sheet.tsx");
    expect(kit).toContain("navigation.setOptions({ dismissible: !guarded });");
    expect(kit).toContain('navigation.addListener("sheetDismissAttempt", () => latest.current?.())');
  });

  test("the screen's host opens it: the agent picked as the web picks it, the work held, the sheet pushed", () => {
    const platform = src("features/extensions/platform.ts");
    expect(platform).toContain("const early = agentRunPick({ ...input, levels: null });");
    expect(platform).toMatch(
      /const handle = createAgentRun\(\s*\{ api: api\.extensions, connection, orgId, extensionId: extension\.id \},\s*request,\s*pick,?\s*\);/,
    );
    expect(platform).toContain("const key = holdRun({");
    expect(platform).toContain("router.push(agentRunHref(key));");
    // The running screen owns it: its work closes with it.
    const screens = src("features/extensions/ExtensionScreens.tsx");
    expect(screens).toContain("    sessionId,\n  );");
    expect(screens).toContain("closeRunsOf(sessionId);");
  });

  test("the agents screen takes the waiting work once, Save goes back to it, and leaving shows its sheet again", () => {
    const settings = src("features/extensions/ExtensionsSettings.tsx");
    expect(settings).toContain("const [waiting] = useState(() => (run && heldRun(run)?.granting ? run : null));");
    expect(settings).toContain(
      "if (waiting && resumeGranted(waiting)) setTimeout(() => router.push(agentRunHref(waiting)), 0);",
    );
    expect(settings).toContain("if (waiting) goBack();");
    expect(app("(app)/(main,sheet)/settings/extensions/[id].tsx")).toContain("run={isSafeId(run) ? run : undefined}");
  });

  test("the phone picks among the agents it knows that read the extension, as the web does", () => {
    const agentById = new Map([
      ["a-hand", { id: "a-hand", name: "Ana" }],
      ["a-dev", { id: "a-dev", name: "Dev" }],
    ]);
    const levels = askCandidates(
      [
        { agentId: "a-dev", level: "read" },
        { agentId: "a-gone", level: "read" },
      ],
      agentById,
      () => true,
    );
    expect(levels.map((l) => l.agentId)).toEqual(["a-dev"]);
    const base = { wanted: null, named: undefined, talks: true, asks: () => true, rightHand: "a-hand" };
    expect(agentRunPick({ ...base, levels })).toEqual({ agentId: "a-dev" });
    expect(agentRunPick({ ...base, levels: [] })).toEqual({
      agentId: null,
      blocked: { code: "no_agent", agentId: "a-hand" },
    });
  });
});

describe("a bound text box on a screen", () => {
  test("typing isn't replaced by its own echo; a value from outside (an agent's draft) replaces it", () => {
    let s = { text: "", sent: "" };
    s = typedStep(s, { typed: "Hi" });
    s = typedStep(s, { value: "Hi" });
    expect(s.text).toBe("Hi");
    s = typedStep(s, { typed: "Hi M" });
    s = typedStep(s, { value: "Hi M" });
    expect(s).toEqual({ text: "Hi M", sent: "Hi M" });
    // The agent's answer applied with `set`: the box shows it, and typing goes on from it.
    s = typedStep(s, { value: "Hi Marta, thanks for the screenshot." });
    expect(s.text).toBe("Hi Marta, thanks for the screenshot.");
    s = typedStep(s, { typed: "Hi Marta, thanks for the screenshot!" });
    expect(s.text).toBe("Hi Marta, thanks for the screenshot!");
    // The screen clearing it after a send.
    expect(typedStep(s, { value: "" }).text).toBe("");
  });

  test("bound, it types into the screen's state and the screen clears it; unbound, it keeps and clears its own", () => {
    const composer = fn(src("features/extensions/AtoNodes.tsx"), "ComposerNode");
    expect(composer).toContain("const bound = node.value !== null && node.change !== null;");
    expect(composer).toContain('const [typed, setTyped] = useTyped(node.value ?? "", (v) => node.change?.(v));');
    expect(composer).toContain("value={bound ? typed : own}");
    expect(composer).toContain('if (ok && !bound) setOwn("");');
  });
});

describe("the line in the conversation the work went on in", () => {
  const notice = {
    body: "",
    meta: {
      notice: {
        kind: "screen_run",
        text: "From Support: Draft a reply",
        from: "Support",
        refs: { extensionId: "e1", request: "Draft a reply" },
      },
    },
  };
  const names = { author: "Ana", agentByHandle: () => null };

  test("names the extension as the app does in the reader's language, with the extensions' mark", () => {
    const line = eventLineOf(notice as never, { ...names, extensionName: (id) => (id === "e1" ? "Suporte" : null) });
    expect(line?.values.extension).toBe("Suporte");
    expect(line?.icon).toBe("puzzle");
    // Uninstalled since: the name it came with.
    expect(eventLineOf(notice as never, { ...names, extensionName: () => null })?.values.extension).toBe("Support");
  });

  test("only that line asks for the list of extensions: the conversation's other lines call no extra hook", () => {
    const line = src("features/chat/EventLine.tsx");
    expect(line).toContain('return noticeOf(message.meta)?.kind === "screen_run" ? (');
    expect(line).toContain("<ScreenRunLine message={message} fold={fold} gap={gap} />");
    const screenRun = fn(line, "ScreenRunLine");
    expect(screenRun).toContain("useExtensions(orgId, i18n.language)");
    expect(screenRun).toContain("extensionName={(id) => extensions.data?.find((e) => e.id === id)?.name ?? null}");
    expect(fn(line, "Line")).not.toContain("useExtensions");
  });
});
