import { type AgentAnswer, LIMITS } from "@agenteschat/ato";
import type { AgentRunRequest, RValue } from "@agenteschat/ato/runtime";
import {
  type AgentRunState,
  type AgentRunStep,
  agentRunActions,
  agentRunCan,
  agentRunHead,
  agentRunNow,
  agentRunOpen,
  agentRunProblems,
  agentRunRetryNote,
  agentRunSteps,
  agentRunStepsFoldText,
  agentRunStepsView,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { AccessibilityInfo, Alert, Pressable, StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  type ButtonProps,
  GroupedList,
  Icon,
  Locked,
  SheetBar,
  SheetScreen,
  Text,
  TOUCH,
  useToast,
} from "@/ui";
import { goBack, router } from "@/ui/navigation";
import { useRouteSheetGuard } from "@/ui/Sheet";
import { useOpenDm } from "../new/useOpenDm";
import { AgentFace } from "../shared/Face";
import { useColors, useDirectory } from "../shared/hooks";
import { SheetTitle } from "../shared/PromptForm";
import { copyText, tapHaptic } from "../shared/parts";
import { TextArea } from "../shared/TextArea";
import { formFieldRows, useTyped } from "./AtoForm";
import { ValueLine } from "./AtoNodes";
import { closeRun, type HeldRun, heldRun, startGranting, useHeldRun } from "./agent-run-store";
import { type AgentRunButton, agentRunGuard, agentRunSheetButtons, grantHref } from "./logic";

/**
 * An agent working in place on an extension's screen (ADR 0275), in the system's sheet over it: the agent's face at work
 * on its aura, the request on one line, its steps in plain words (what it looked through, by the table's own name),
 * then the answer to edit (a text, or each value as the screen's forms draw it, with what the record holds now) and the
 * buttons, wide, the main one first. The state, the buttons and the words are the shared client's (`createAgentRun`,
 * `agentRunActions`, `agentRunHead`, `agentRunSteps`), the same as the web's dialog; this file only draws them.
 *
 * The sheet going any way closes the work (`closeRun`: what is under way stops, nobody would see its answer), unless it
 * only stepped away while access is given ("Give access"). A pull down asks first when that would stop the work or lose
 * what the person typed; the × and the buttons do what they say.
 */
export function AgentRunSheet({ runKey }: { runKey: string }) {
  const run = useHeldRun(runKey);
  const focused = useIsFocused();
  // What goes on once the sheet is gone (the conversation, the agents screen): opened over the screen, not under a sheet.
  const after = useRef<(() => void) | null>(null);
  const applied = useRef(false);
  const left = useRef(false);
  const leave = useCallback((then: (() => void) | null = null, wasApplied = false) => {
    if (left.current) return;
    left.current = true;
    after.current = then;
    applied.current = wasApplied;
    goBack();
  }, []);
  // A key it doesn't hold (the app restarted with this sheet in its history), or work closed elsewhere (its screen
  // went): the sheet leaves at once.
  useEffect(() => {
    if (!run && focused) leave();
  }, [run, focused, leave]);
  useEffect(
    () => () => {
      const held = heldRun(runKey);
      if (held && !held.granting) closeRun(runKey, applied.current);
      const then = after.current;
      after.current = null;
      if (then) setTimeout(then, 0);
    },
    [runKey],
  );
  if (!run) return <SheetScreen fit />;
  return <RunSheet run={run} leave={leave} />;
}

type Leave = (then?: (() => void) | null, applied?: boolean) => void;

function RunSheet({ run, leave }: { run: HeldRun; leave: Leave }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory();
  const toast = useToast();
  const openDm = useOpenDm();
  const { handle, request, extension } = run;
  const state = useSyncExternalStore(handle.subscribe, handle.state);
  const [showRequest, setShowRequest] = useState(false);
  // "Try again" opens a line for what should change, and then sends it.
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const [continuing, setContinuing] = useState(false);

  // An agent the directory doesn't know (yet) is still someone: the app's word for it.
  const agentName = state.agentId ? (dir.anyAgent(state.agentId)?.name ?? t("channel.unknownAgent")) : "";
  const open = agentRunOpen(state);
  const can = agentRunCan(org, state, (id) => dir.agentById.get(id), extension);
  // Applying, the other buttons stay where they were, unavailable: nothing moves under the finger.
  const applying = state.phase === "applying";
  const actions = agentRunActions(applying ? { ...state, phase: "answered" } : state, request, can);
  const names = { agent: agentName, extension: extension.name };
  const head = agentRunHead(t, i18n.language, state, names);
  const steps = agentRunSteps(t, state.work, { tables: request.tables, extension: extension.name });
  const textAnswer = typeof state.draft === "string" ? state.draft : null;
  const ended = state.phase === "failed" || state.phase === "stopped" || state.phase === "blocked";
  const buttons = agentRunSheetButtons(actions, { ended, copyable: textAnswer !== null });
  const hasAnswer = state.answered !== null;
  // Once it answered, the answer has the room: the steps fold behind one line that opens them.
  const folded = state.phase === "answered" || state.phase === "applying";

  // What the sheet shows now, said as it changes: a screen reader hears the work end, or the answer come.
  const said = useRef(head.title);
  useEffect(() => {
    if (said.current === head.title) return;
    said.current = head.title;
    AccessibilityInfo.announceForAccessibility(head.title);
  }, [head.title]);

  const guard = agentRunGuard(state, note.trim() !== "");
  useRouteSheetGuard(
    guard === null
      ? null
      : () => {
          if (guard === "busy") return;
          if (guard === "working")
            Alert.alert(
              t("mobile.extensions.agentRun.leaveTitle", { agent: agentName }),
              t("mobile.extensions.agentRun.leaveText"),
              [
                { text: t("mobile.extensions.agentRun.keepOpen"), style: "cancel" },
                { text: t("mobile.extensions.agentRun.stopAndClose"), style: "destructive", onPress: () => leave() },
              ],
            );
          else
            Alert.alert(t("mobile.agentEdit.discardTitle"), t("mobile.agentEdit.discardText"), [
              { text: t("mobile.agentEdit.keepEditing"), style: "cancel" },
              { text: t("mobile.agentEdit.discard"), style: "destructive", onPress: () => leave() },
            ]);
        },
  );

  const failed = (error: unknown) => toast({ title: errorText(t, error, i18n.language), icon: "x" });
  const retry = () => {
    if (!noting) {
      setNoting(true);
      return;
    }
    const words = note;
    setNoting(false);
    setNote("");
    void handle.retry(words);
  };
  const apply = async () => {
    const result = await handle.apply();
    // Applied: the screen goes on. No screen left to take it: nothing more to do here. Refused: the answer stays.
    if (result.ok) leave(null, true);
    else if (result.gone) leave();
  };
  const goOn = async () => {
    const agentId = state.agentId;
    if (!agentId || continuing) return;
    setContinuing(true);
    try {
      const { draft } = await handle.continueInChat(noting ? note : null);
      // What the person typed here waits in the conversation's field, unsent.
      leave(() => openDm({ agentId }, draft ? { compose: true, text: draft, push: true } : { push: true }));
    } catch (error) {
      failed(error);
      setContinuing(false);
    }
  };
  const grant = () => {
    const agentId = state.blocked?.agentId ?? null;
    // The request waits, held, while the extension's agents screen shows; it goes on when that screen goes.
    startGranting(run.key, agentId);
    leave(() => router.push(grantHref(extension.id, agentId, run.key)));
  };
  const copy = (text: string) =>
    void copyText(text, { confirm: () => toast({ title: t("extensions.screen.copied"), icon: "check" }) }).then(
      (copied) => {
        if (!copied) toast({ title: t("extensions.screen.copyFailed"), icon: "x" });
      },
    );

  // Each button's words and press; which show, and the main one, are `agentRunSheetButtons`'.
  const pressOf: Record<AgentRunButton, Omit<ButtonProps, "variant">> = {
    apply: {
      label: request.applyLabel ?? t("extensions.agentRun.apply"),
      wrap: true,
      loading: applying,
      disabled: !actions.mayApply,
      onPress: () => void apply(),
    },
    grant: { label: t("extensions.screen.askNoAccess.grant"), onPress: grant },
    copy: { label: t("common.copy"), disabled: applying, onPress: () => copy(textAnswer ?? "") },
    retry: { label: t("common.retry"), disabled: applying, onPress: retry },
    continue: {
      label: t("extensions.agentRun.continue"),
      loading: continuing,
      disabled: applying || continuing,
      onPress: () => void goOn(),
    },
    stop: {
      label: t("extensions.agentRun.stop"),
      loading: state.stopping,
      disabled: state.stopping,
      onPress: () => void handle.stop().catch(failed),
    },
    close: { label: t("common.close"), onPress: () => leave() },
  };

  const face =
    state.agentId && !(state.phase === "blocked" && state.blocked?.code === "no_agent") ? (
      // At work it wears its aura; waiting for its computer, it rests.
      <AgentFace
        agentId={state.agentId}
        size={TITLE_FACE}
        mode={state.phase === "waiting" ? "rest" : open ? "think" : "idle"}
        live={open}
      />
    ) : undefined;

  return (
    <SheetScreen fit>
      {/* While the answer is applied the × waits: the write ends in a moment, and the sheet closes with it. */}
      <SheetBar
        inset
        onClose={() => {
          if (!applying) leave();
        }}
      />
      <SheetTitle
        {...(face ? { leading: face } : {})}
        title={head.title}
        {...(head.text ? { subtitle: head.text } : {})}
      />
      {/* On one line beside its button; opened, all of it, with the button under it rather than beside its lines. */}
      <View style={showRequest ? styles.requestOpen : styles.request}>
        <Text
          variant="small"
          tone="muted"
          style={showRequest ? undefined : styles.grow}
          selectable={showRequest}
          {...oneLine(showRequest)}
        >
          {showRequest ? request.text : request.text.replace(/\s+/g, " ").trim()}
        </Text>
        <Button
          variant="text"
          size="sm"
          label={showRequest ? t("extensions.agentRun.hideRequest") : t("extensions.agentRun.seeRequest")}
          onPress={() => setShowRequest(!showRequest)}
        />
      </View>
      {/* The agent's own words when it said why it couldn't: they go on from the title's "couldn't do it:". */}
      {state.phase === "failed" && head.said ? (
        <Text variant="body" selectable>
          {head.said}
        </Text>
      ) : null}
      {steps.length > 0 ? (
        <Steps
          // A new request's steps start folded again (a try again), as do an answer's.
          key={`${state.run?.id ?? "new"}:${folded ? "folded" : "working"}`}
          steps={steps}
          folded={folded}
        />
      ) : null}
      {hasAnswer ? (
        <Answer
          state={state}
          request={request}
          editable={state.phase === "answered"}
          label={t("extensions.agentRun.answered", { agent: agentName })}
          problems={agentRunProblems(t, i18n.language, request, state.applyError)}
          onEdit={(draft) => handle.edit(draft)}
        />
      ) : null}
      {hasAnswer && state.answered?.why ? (
        <Text variant="small" tone="muted">
          {t("extensions.agentRun.why", { text: state.answered.why })}
        </Text>
      ) : null}
      {state.phase === "answered" ? <AnswerNotes state={state} request={request} names={names} /> : null}
      {noting ? (
        <TextArea
          value={note}
          onChangeText={setNote}
          placeholder={t("extensions.agentRun.retryNote")}
          accessibilityLabel={t("extensions.agentRun.retryNote")}
          maxLength={LIMITS.agentRunNoteChars}
          minHeight={NOTE_HEIGHT}
          autoFocus
        />
      ) : null}
      <View style={styles.buttons}>
        {buttons.map(({ key, primary }) => (
          <Button key={key} variant={primary ? "primary" : "secondary"} wide {...pressOf[key]} />
        ))}
      </View>
    </SheetScreen>
  );
}

/** The request on one line, the rest cut by the line's own ellipsis; opened, all of it. */
const oneLine = (shown: boolean) => (shown ? {} : { numberOfLines: 1 });

/**
 * The agent's steps in plain words (`agentRunSteps`): what it looked through, by the table's own name, as quiet lines,
 * the one under way in the text's own color. While it works the last few show, after the app's fold line (its words,
 * then a chevron that turns, as the chat's steps) that opens the ones before; once it answered all of them fold behind
 * that line ("3 steps"). It starts closed for each request and for its answer (the sheet keys it).
 */
function Steps({ steps, folded }: { steps: AgentRunStep[]; folded: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const [open, setOpen] = useState(false);
  const view = agentRunStepsView(steps, { folded });
  const list = (items: AgentRunStep[]) =>
    items.map((step) => (
      <Text key={step.key} variant="small" tone={step.running ? "ink" : "muted"}>
        {step.text}
      </Text>
    ));
  return (
    <View style={styles.steps}>
      {view.fold ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => {
            tapHaptic();
            setOpen(!open);
          }}
          hitSlop={{ top: (TOUCH - FOLD_H) / 2, bottom: (TOUCH - FOLD_H) / 2 }}
          style={({ pressed }) => [styles.fold, pressed ? styles.pressed : null]}
        >
          <Text variant="small" tone="ink2">
            {agentRunStepsFoldText(t, view.fold)}
          </Text>
          <View style={open ? styles.flip : undefined}>
            <Icon name="chev" size={13} color={c.faint} />
          </View>
        </Pressable>
      ) : null}
      {open ? list(view.folded) : null}
      {list(view.shown)}
    </View>
  );
}

/**
 * Where an answer stands besides its values: that applying it was refused, why a try again over it ended or was refused
 * (the answer stays), and that the person can't make the change the screen would.
 */
function AnswerNotes({
  state,
  request,
  names,
}: {
  state: AgentRunState;
  request: AgentRunRequest;
  names: { agent: string; extension: string };
}) {
  const { t, i18n } = useTranslation();
  const ended = agentRunRetryNote(t, i18n.language, state, names);
  return (
    <>
      {state.applyError ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
          {t("extensions.agentRun.applyFailed")}
        </Text>
      ) : null}
      {ended?.lines.map((line) => (
        <Text key={line} variant="small" tone="muted">
          {line}
        </Text>
      ))}
      {ended?.said ? (
        <Text variant="small" selectable>
          {ended.said}
        </Text>
      ) : null}
      {request.apply && !request.mayApply ? (
        <Text variant="small" tone="muted">
          {t("extensions.agentRun.cantApply")}
        </Text>
      ) : null}
    </>
  );
}

/**
 * The answer to edit: a text as the sheets' long field, values each as a form draws its field, with what the record
 * holds now under the value suggested (`agentRunNow`). Read only while a try again works or it is applied.
 */
function Answer({
  state,
  request,
  editable,
  label,
  problems,
  onEdit,
}: {
  state: AgentRunState;
  request: AgentRunRequest;
  editable: boolean;
  /** The name of a text answer, which has no label of the package's. */
  label: string;
  problems: { byKey: ReadonlyMap<string, string>; rest: string[] };
  onEdit: (draft: AgentAnswer) => void;
}) {
  const draft = state.draft;
  const rest = problems.rest.map((text) => (
    <Text key={text} variant="footnote" tone="danger">
      {text}
    </Text>
  ));
  if (request.shape.kind === "text")
    return (
      <Locked when={!editable} style={styles.answer}>
        <AnswerText value={typeof draft === "string" ? draft : ""} label={label} onEdit={onEdit} />
        {rest}
      </Locked>
    );
  const keyed = request.shape.kind === "keys";
  const values = draft && typeof draft === "object" ? (draft as Record<string, unknown>) : {};
  const current = state.answered?.current ?? null;
  return (
    <Locked when={!editable} style={styles.answer}>
      <GroupedList>
        {request.fields.flatMap((field) => {
          const now = agentRunNow(current, field.key);
          return formFieldRows({
            field,
            value: keyed ? (values[field.key] ?? null) : draft,
            error: problems.byKey.get(field.key),
            set: (v) => onEdit(keyed ? { ...values, [field.key]: v ?? null } : ((v ?? null) as AgentAnswer)),
            note: now ? <NowLine value={request.display(field.key, now.value)} /> : undefined,
          });
        })}
      </GroupedList>
      {rest}
    </Locked>
  );
}

/** A text answer: typed here while it is typed, and replaced only by a new answer (a try again), never its own echo. */
function AnswerText({ value, label, onEdit }: { value: string; label: string; onEdit: (text: string) => void }) {
  const [text, setText] = useTyped(value, onEdit);
  return (
    <TextArea
      value={text}
      onChangeText={setText}
      accessibilityLabel={label}
      minHeight={ANSWER_HEIGHT}
      maxHeight={ANSWER_MAX}
    />
  );
}

/** What the record holds now, under the value the agent suggests: quiet, in the screen's own words for it. */
function NowLine({ value }: { value: RValue }) {
  const { t } = useTranslation();
  return (
    <View style={styles.now}>
      <Text variant="footnote" tone="muted">
        {t("extensions.agentRun.now")}
      </Text>
      <View style={styles.grow}>
        <ValueLine value={value} variant="footnote" lines={2} />
      </View>
    </View>
  );
}

/** The face before the title, as the sheets' title tiles. */
const TITLE_FACE = 40;
/** The steps' fold line: a small line's height and a little room, reaching a finger's target with its slop. */
const FOLD_H = 28;
/** The line for what should change: one line's room, growing with what is typed. */
const NOTE_HEIGHT = 44;
/** A draft opens with room for a few lines and grows to about half a phone's height, then scrolls inside. */
const ANSWER_HEIGHT = 120;
const ANSWER_MAX = 320;

const styles = StyleSheet.create({
  request: { flexDirection: "row", alignItems: "center", gap: 8 },
  requestOpen: { alignItems: "flex-start" },
  grow: { flex: 1, minWidth: 0 },
  steps: { gap: 4, alignItems: "stretch" },
  fold: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, minHeight: FOLD_H },
  pressed: { opacity: 0.6 },
  flip: { transform: [{ rotate: "180deg" }] },
  answer: { gap: 8 },
  now: { flexDirection: "row", alignItems: "flex-start", gap: 6, paddingTop: 2 },
  buttons: { gap: 8, paddingTop: 4 },
});
