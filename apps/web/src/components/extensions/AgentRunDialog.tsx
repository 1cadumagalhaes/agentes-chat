import { type AgentAnswer, LIMITS } from "@agenteschat/ato";
import type { AgentRunRequest, RFormField } from "@agenteschat/ato/runtime";
import {
  type AgentRunActions,
  type AgentRunHandle,
  type AgentRunState,
  type AgentRunStep,
  agentRunActions,
  agentRunCan,
  agentRunHead,
  agentRunNow,
  agentRunOpen,
  agentRunPrimary,
  agentRunProblems,
  agentRunRetryNote,
  agentRunSteps,
  agentRunStepsFoldText,
  agentRunStepsView,
  type ExtensionSummary,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Disclosure,
  Field,
  Icon,
  type IconName,
  Input,
  Locked,
  Switch,
} from "@agenteschat/ui";
import { type ReactNode, useId, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { FieldControl, ValueView } from "./AtoView";

/**
 * An agent working in place on an extension's screen (ADR 0275), in our dialog: the agent's face with its working sign,
 * the request on one line, its steps in plain words (what it looked through, by the table's own name), then the answer
 * to edit, with the record's value now under each value it proposes. Apply hands the answer to the screen, which
 * writes it as the person's own; nothing else is written. The state, the buttons and the words are the shared
 * client's (`createAgentRun`, `agentRunActions`, `agentRunHead`, `agentRunSteps`), the same as the phone's sheet; this
 * file only draws them. Closing it while the agent works stops the work (the host disposes the handle): nobody would
 * see the answer.
 */
export function AgentRunDialog({
  handle,
  request,
  extension,
  onClose,
  onApplied,
  onContinued,
  onGrant,
  onCopy,
}: {
  handle: AgentRunHandle;
  request: AgentRunRequest;
  extension: Pick<ExtensionSummary, "name" | "agentLevels">;
  /** Closed without applying (×, Close, Esc or a press outside when nothing would be lost). */
  onClose: () => void;
  /** The screen took the answer; `gone`: there was no screen left to take it. */
  onApplied: (gone: boolean) => void;
  /** It went on in the person's DM with the agent: what they typed here goes to that conversation's field. */
  onContinued: (agentId: string, draft: string | null) => void;
  /** "Give access": the agent it was for, or none when no agent could read the extension. */
  onGrant: (agentId: string | null) => void;
  onCopy: (text: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const toast = useToast();
  const state = useSyncExternalStore(handle.subscribe, handle.state);
  const [showRequest, setShowRequest] = useState(false);
  // "Try again" opens a line for what should change, with its own Try again.
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const [continuing, setContinuing] = useState(false);

  const agent = state.agentId ? dir.anyAgent(state.agentId) : undefined;
  // An agent the directory doesn't know (yet) is still someone: the app's word for it, never "Answer from ".
  const agentName = state.agentId ? (agent?.name ?? t("channel.unknownAgent")) : "";
  const open = agentRunOpen(state);
  const can = agentRunCan(org, state, (id) => dir.agentById.get(id), extension);
  // Applying, the other buttons stay where they were, unavailable: nothing moves under the pointer.
  const applying = state.phase === "applying";
  const actions: AgentRunActions = agentRunActions(applying ? { ...state, phase: "answered" } : state, request, can);
  // One primary: the screen's Apply, else Copy; Give access; Try again once it ended without an answer.
  const primary = agentRunPrimary(actions);

  const names = { agent: agentName, extension: extension.name };
  const head = agentRunHead(t, i18n.language, state, names);
  const steps = agentRunSteps(t, state.work, { tables: request.tables, extension: extension.name });
  // The face, while someone is asked: at work it wears its working sign. Waiting for its computer it rests: the face's
  // waiting look means a person's decision, and nothing here waits on the person.
  const face =
    state.agentId && !(state.phase === "blocked" && state.blocked?.code === "no_agent") ? (
      <AgentAvatar
        agentId={state.agentId}
        size="sm"
        name={agentName}
        state={open && state.phase !== "waiting" ? "thinking" : "idle"}
      />
    ) : undefined;

  const retry = () => {
    const said = noting ? note : null;
    setNoting(false);
    setNote("");
    void handle.retry(said);
  };
  const stop = () => {
    handle.stop().catch((error: unknown) => toast.show(errorText(t, error, i18n.language), "error"));
  };
  const apply = async () => {
    const result = await handle.apply();
    if (result.ok) onApplied(false);
    else if (result.gone) onApplied(true);
  };
  const goOn = async () => {
    const agentId = state.agentId;
    if (!agentId || continuing) return;
    setContinuing(true);
    try {
      const { draft } = await handle.continueInChat(noting ? note : null);
      onContinued(agentId, draft);
    } catch (error) {
      toast.show(errorText(t, error, i18n.language), "error");
      setContinuing(false);
    }
  };

  // An answer came: it shows (a value cleared to nothing too) and stays while a try again works.
  const hasAnswer = state.answered !== null;
  const editable = state.phase === "answered";
  const textAnswer = typeof state.draft === "string" ? state.draft : null;
  const ended = state.phase === "failed" || state.phase === "stopped" || state.phase === "blocked";
  const body = (
    <>
      {/* What the screen asked, on one line until opened: plain text, not the head's live line. */}
      <div className={showRequest ? "ext-run__ask ext-run__ask--open" : "ext-run__ask"}>
        {showRequest ? (
          <p className="ext-run__request">{request.text}</p>
        ) : (
          <span className="ext-run__ask-text">{oneLine(request.text)}</span>
        )}
        <Button variant="link" aria-expanded={showRequest} onClick={() => setShowRequest(!showRequest)}>
          {showRequest ? t("extensions.agentRun.hideRequest") : t("extensions.agentRun.seeRequest")}
        </Button>
      </div>
      {/* The agent's own words when it said why it couldn't: they go on from the title's "couldn't do it:". */}
      {state.phase === "failed" && head.said && <p className="ext-run__said">{head.said}</p>}
      {steps.length > 0 && (
        <Steps
          steps={steps}
          // Once it answered, the answer has the room: the steps fold behind one line that opens them.
          folded={state.phase === "answered" || state.phase === "applying"}
          // A new request's steps start folded again (a try again), as do an answer's.
          runKey={state.run?.id ?? "new"}
        />
      )}
      {hasAnswer && (
        <Answer
          state={state}
          request={request}
          editable={editable}
          label={t("extensions.agentRun.answered", { agent: agentName })}
          problems={agentRunProblems(t, i18n.language, request, state.applyError)}
          onEdit={(draft) => handle.edit(draft)}
        />
      )}
      {hasAnswer && state.answered?.why && (
        <p className="ext-run__line">{t("extensions.agentRun.why", { text: state.answered.why })}</p>
      )}
      {state.phase === "answered" && <AnswerNotes state={state} request={request} names={names} />}
      {noting && (
        <form
          className="ext-run__note"
          onSubmit={(e) => {
            e.preventDefault();
            retry();
          }}
        >
          <Field label={t("extensions.agentRun.retryNote")}>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={LIMITS.agentRunNoteChars}
              autoFocus
            />
          </Field>
          <Button type="submit">{t("common.retry")}</Button>
        </form>
      )}
    </>
  );

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={head.title}
      // The head's live line: a block's what to do, right under its title.
      subtitle={head.text ?? undefined}
      leading={face}
      closeLabel={t("common.close")}
      width={560}
      // An edited answer or a typed note stays on a stray press outside or Esc; so does work under way, which closing
      // would stop. The × and the buttons close it.
      unsaved={open || state.edited || note.trim() !== ""}
      className="ext-run-dialog"
    >
      {/* The title is no live region: what the dialog shows now is said here as it changes. */}
      <span className="ac-visually-hidden" role="status">
        {head.title}
      </span>
      <DialogBody className="ext-run">{body}</DialogBody>
      <DialogFooter
        // Going on in the conversation is a quiet way out beside the buttons, never one of them: an apply label of the
        // package's own length then never leaves the main button alone on a row.
        note={
          actions.continue ? (
            <Button
              variant="link"
              icon="message"
              loading={continuing}
              disabled={applying || continuing}
              onClick={() => void goOn()}
            >
              {t("extensions.agentRun.continue")}
            </Button>
          ) : undefined
        }
      >
        {ended && <Button onClick={onClose}>{t("common.close")}</Button>}
        {actions.stop && (
          <Button loading={state.stopping} disabled={state.stopping} onClick={stop}>
            {t("extensions.agentRun.stop")}
          </Button>
        )}
        {actions.retry && !noting && (
          <Button
            variant={primary === "retry" ? "primary" : "default"}
            disabled={applying}
            onClick={() => setNoting(true)}
          >
            {t("common.retry")}
          </Button>
        )}
        {actions.copy && textAnswer !== null && (
          <Button
            variant={primary === "copy" ? "primary" : "default"}
            icon="copy"
            disabled={applying}
            onClick={() => onCopy(textAnswer)}
          >
            {t("common.copy")}
          </Button>
        )}
        {actions.grant && (
          <Button variant="primary" onClick={() => onGrant(state.blocked?.agentId ?? null)}>
            {t("extensions.screen.askNoAccess.grant")}
          </Button>
        )}
        {actions.apply && (
          <Button variant="primary" loading={applying} disabled={!actions.mayApply} onClick={() => void apply()}>
            {request.applyLabel ?? t("extensions.agentRun.apply")}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}

/** The request on the dialog's one line: its lines joined, the rest cut by the line's own ellipsis. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * Where an answer stands besides its values: the reason a try again over it ended or was refused (the answer stays),
 * and that the person can't make the change the screen would.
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
  // Why the try again gave nothing (a reason, and what to do when there is something), then that the answer stays.
  const ended = agentRunRetryNote(t, i18n.language, state, names);
  return (
    <>
      {state.applyError && (
        <Line icon="alert" tone="danger" alert>
          {t("extensions.agentRun.applyFailed")}
        </Line>
      )}
      {ended && (
        <Line icon="info">
          {ended.lines.map((line) => (
            <span key={line} className="ext-run__sub">
              {line}
            </span>
          ))}
        </Line>
      )}
      {ended?.said && <p className="ext-run__said">{ended.said}</p>}
      {request.apply && !request.mayApply && <Line icon="info">{t("extensions.agentRun.cantApply")}</Line>}
    </>
  );
}

/**
 * The agent's steps in plain words (`agentRunSteps`): what it looked through, by the table's own name, as quiet lines,
 * the one under way in the text's own color. While it works the last few show, after the app's fold line that opens
 * the ones before; once it answered all of them fold behind that line ("3 steps"). The line's words stay as they are
 * open or closed (its chevron turns), and it starts closed for each request and for its answer.
 */
function Steps({ steps, folded, runKey }: { steps: AgentRunStep[]; folded: boolean; runKey: string }) {
  const { t } = useTranslation();
  const view = agentRunStepsView(steps, { folded });
  const list = (items: AgentRunStep[]) =>
    items.length > 0 && (
      <ol className="ext-run__step-list">
        {items.map((step) => (
          <li
            key={step.key}
            className="ext-run__step"
            data-state={step.running ? "running" : step.failed ? "failed" : "done"}
          >
            {step.text}
          </li>
        ))}
      </ol>
    );
  return (
    <div className="ext-run__steps">
      {view.fold && (
        <Disclosure key={`${runKey}:${view.fold.kind}`} summary={agentRunStepsFoldText(t, view.fold)}>
          {list(view.folded)}
        </Disclosure>
      )}
      {list(view.shown)}
    </div>
  );
}

/** A state of the request as one line of text in its tone, after its icon. */
function Line({
  icon,
  tone,
  alert,
  children,
}: {
  icon: IconName;
  tone?: "danger";
  alert?: boolean;
  children: ReactNode;
}) {
  return (
    <p className="ext-run__line ac-iconline" data-tone={tone} role={alert ? "alert" : undefined}>
      <Icon name={icon} size={14} />
      <span className="ext-run__line-text">{children}</span>
    </p>
  );
}

/**
 * The answer to edit: a text as a long field, values each as a form draws its field, with what the record holds now
 * under it (`agentRunNow`). Read only while a try again works or it is applied.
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
  const { t } = useTranslation();
  const keyed = request.shape.kind === "keys";
  const draft = state.draft;
  const valueAt = (key: string): unknown =>
    keyed ? (draft && typeof draft === "object" ? (draft as Record<string, unknown>)[key] : null) : draft;
  const set = (key: string, value: unknown) =>
    onEdit(
      keyed
        ? { ...(draft && typeof draft === "object" ? draft : {}), [key]: value ?? null }
        : ((value ?? null) as AgentAnswer),
    );
  const current = state.answered?.current ?? null;
  return (
    <Locked when={!editable}>
      <div className="ext-run__answer">
        {request.fields.map((field) => (
          <AnswerField
            key={field.key}
            field={field}
            value={valueAt(field.key)}
            now={agentRunNow(current, field.key)}
            // A draft (a text, or one long text) is named by the dialog's title; a value, by its field's label.
            label={field.label === "" || (!keyed && field.multiline) ? null : field.label}
            hiddenLabel={label}
            error={problems.byKey.get(field.key)}
            display={request.display}
            nowLabel={t("extensions.agentRun.now")}
            set={(v) => set(field.key, v)}
          />
        ))}
        {problems.rest.map((text) => (
          <p key={text} className="ext-run__line" data-tone="danger">
            {text}
          </p>
        ))}
      </div>
    </Locked>
  );
}

function AnswerField({
  field,
  value,
  now,
  label,
  hiddenLabel,
  error,
  display,
  nowLabel,
  set,
}: {
  field: RFormField;
  value: unknown;
  /** What the record holds now for it, when the value is typed like one of its fields and it holds one. */
  now: { value: unknown } | null;
  /** Its label, or null for a draft named only for screen readers (`hiddenLabel`). */
  label: string | null;
  hiddenLabel: string;
  error: string | undefined;
  display: AgentRunRequest["display"];
  nowLabel: string;
  set: (v: unknown) => void;
}) {
  const id = useId();
  // The agent's value in the field's own control, the field's whole width; what the record holds now stays in sight
  // under it, in the field's own line (which also describes the control).
  return (
    <Field
      id={id}
      label={label ?? hiddenLabel}
      error={error}
      example={
        now ? (
          <span className="ext-run__now">
            {nowLabel} <ValueView value={display(field.key, now.value)} />
          </span>
        ) : undefined
      }
      className={label === null ? "ext-run__field ext-run__field--bare" : "ext-run__field"}
    >
      {field.type === "boolean" ? (
        <Switch id={id} checked={value === true} onCheckedChange={set} />
      ) : (
        <FieldControl field={field} value={value} set={set} />
      )}
    </Field>
  );
}
