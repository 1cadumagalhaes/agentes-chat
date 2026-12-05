import type { FieldProblem, ViewParams } from "@agenteschat/ato";
import type { AgentRunRequest, ConfirmRequest, RFrame } from "@agenteschat/ato/runtime";
import {
  type AgentRunBlock,
  type AgentRunHandle,
  type AtoPlatform,
  createAgentRun,
  type ExtensionDetail,
  type OnAppAway,
  useApi,
  useAtoController,
  useExtensionAgents,
  useMe,
} from "@agenteschat/client";
import { managesAgent, mayAsk, writesDm } from "@agenteschat/client/lib/audience";
import { setDraftFor } from "@agenteschat/client/lib/drafts";
import {
  askTarget,
  confirmWords,
  hostOf,
  isContactLink,
  isWebAddress,
  pageEmptyKey,
  problemText,
} from "@agenteschat/client/lib/extensions";
import { can } from "@agenteschat/client/lib/permissions";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { Button, Dialog, DialogBody, DialogFooter, PageHeader, Skeleton, SkeletonGroup } from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { SidePanel } from "@/components/SidePanel";
import { useDirectory } from "@/hooks/useDirectory";
import { useEscClose } from "@/hooks/useEscClose";
import { useToast } from "@/lib/toast";
import { useRealtimeConnection } from "@/realtime/context";
import { CoverUrl } from "./AtoVideo";
import { AtoNode, AtoNodes, PageEmpty } from "./AtoView";
import { ExtensionAgentsDialog } from "./ExtensionAgents";
import { extensionErrorText, fieldProblemText } from "./words";
import "@/components/threads/threads.css";
import "./extensions.css";

/**
 * The dialog of an agent's work in place (ADR 0275), loaded apart: it draws the steps as the chat does, whose code
 * stays out of the pages of extensions that never ask an agent.
 */
const loadAgentRunDialog = () => import("./AgentRunDialog");
const AgentRunDialog = lazy(() => loadAgentRunDialog().then((m) => ({ default: m.AgentRunDialog })));

/**
 * One view of an installed extension, running (ADR 0275 §8): the page in the main column under the app's own header,
 * each sheet it opens in the side panel every pane uses, each dialog in our dialog. The host is this app: the person and
 * their language, names from the directory, our confirmations (in our words when the package wrote none), our toasts,
 * and a link or a message to an agent only after the person sees it.
 */

/** What the person chose before asking an agent that can't read the extension yet. */
type AccessChoice = "grant" | "anyway" | "cancel";

/** An agent working in place on the screen (ADR 0275): its handle, the screen's request, and whether it was applied. */
type AgentRunAsking = {
  kind: "agentRun";
  /** Each request its own dialog: nothing typed in one carries to the next. */
  id: number;
  handle: AgentRunHandle;
  request: AgentRunRequest;
  resolve: (applied: boolean) => void;
};

type Asking =
  | { kind: "confirm"; request: ConfirmRequest; resolve: (ok: boolean) => void }
  | { kind: "link"; href: string; resolve: (ok: boolean) => void }
  | { kind: "access"; agent: string; mayGrant: boolean; resolve: (choice: AccessChoice) => void }
  | AgentRunAsking;

/**
 * A question answered: yes or no, a way on for the access question. An agent's dialog closes for good: its work stops
 * if it was still under way (nobody would see the answer), and the screen hears whether the answer was applied.
 */
function reply(a: Asking, ok: boolean) {
  if (a.kind === "access") return a.resolve(ok ? "anyway" : "cancel");
  if (a.kind === "agentRun") a.handle.dispose();
  a.resolve(ok);
}

/** A question answered no: nothing waits on it. */
const answerNo = (a: Asking) => reply(a, false);

/** Who a screen's request goes to: an agent, or why nobody can take it yet (`blocked`). */
type RunPick = { agentId: string | null; blocked?: AgentRunBlock };

/**
 * The page going out of sight (another tab, the window minimized) or away (a reload, the tab closing, another site):
 * each video saves where it is then (ADR 0275 §11). Both are heard, as browsers don't agree on which comes on a
 * close; a place already saved isn't saved again.
 */
const onPageAway: OnAppAway = (then) => {
  const hidden = () => {
    if (document.visibilityState === "hidden") then();
  };
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", then);
  return () => {
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", then);
  };
};

export function AtoScreen({
  extension,
  view,
  params,
  title,
  lead,
  tabs,
  onNavigate,
  onBack,
}: {
  extension: ExtensionDetail;
  view: string;
  params: ViewParams;
  /** The header's title instead of the page's own: the extension's name on its pages, whose tabs name the page. */
  title?: string;
  /** Before the page's title: the way back from a view that isn't one of the extension's pages. */
  lead?: ReactNode;
  /** Under the page's title: the extension's pages. */
  tabs?: ReactNode;
  onNavigate: (view: string, params: ViewParams) => void;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const me = useMe().data?.user;
  const dir = useDirectory(org.id);
  const toast = useToast();
  const navigate = useNavigate();
  const api = useApi();
  // A video's cover picture, from this server (ADR 0275 §11).
  const coverUrl = useCallback(
    (source: string, width: 480 | 960) => api.extensions.coverUrl(org.id, extension.id, source, width),
    [api, org.id, extension.id],
  );
  // Which agents can read its records: an "ask" or an agent's work in place goes to one of them, or says first that
  // the agent can't (ADR 0275 §8). Only read when its screens ask agents anything.
  const readers = useExtensionAgents(
    org.id,
    extension.capabilities.ask || extension.capabilities.agentRuns ? extension.id : null,
  );
  const connection = useRealtimeConnection();
  // "Give access" from an agent's dialog that nobody, or not the agent named, could take: the dialog it was for.
  const [grantingRun, setGrantingRun] = useState<{ asking: AgentRunAsking; agentId: string | null } | null>(null);
  // "Give access" from that question: the agent it was for, and the words that go to it once it can read.
  const [granting, setGranting] = useState<{ agentId: string; text: string } | null>(null);
  const openAsk = async (agentId: string, text: string) => {
    setDraftFor(`agent:${agentId}`, text);
    await navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId: org.id, agentId } });
  };
  /**
   * Who an agent's work in place goes to, as for an "ask" (ADR 0275): the agent the screen names, else one that reads
   * the extension (`askTarget`), only among agents the person may ask. The server checks it all again; here the person
   * learns before anything starts that nobody can take it, or not the agent named, with a way to give access. Null
   * when who reads it isn't known (the list didn't load).
   */
  const pickRun = async (agent: string | null, fresh = false): Promise<RunPick | null> => {
    const named = agent ? (dir.agentById.get(agent) ?? dir.agentByHandle.get(agent.toLowerCase())) : undefined;
    const cantTalk = { code: "cant_talk" as const, agentId: named?.id ?? null };
    // Someone who doesn't talk to agents here, an agent that isn't there, or one that doesn't take their requests.
    if (!can(org, "talk_to_agents") || (agent && !named)) return { agentId: cantTalk.agentId, blocked: cantTalk };
    if (named && !mayAsk(org, named)) return { agentId: named.id, blocked: cantTalk };
    const loaded = readers.data && !fresh ? readers : await readers.refetch();
    if (!loaded.data) return null;
    const asks = (id: string) => {
      const a = dir.agentById.get(id);
      return Boolean(a && mayAsk(org, a));
    };
    const right = rightHandOf(dir.agents)?.id ?? null;
    const target = askTarget({
      named: named?.id ?? null,
      current: null,
      rightHand: right && asks(right) ? right : null,
      levels: loaded.data
        .filter((l) => asks(l.agentId))
        .map((l) => ({ ...l, name: dir.agentById.get(l.agentId)?.name ?? "" })),
    });
    if (target.agentId && target.hasAccess) return { agentId: target.agentId };
    if (named) return { agentId: named.id, blocked: { code: "no_access", agentId: named.id } };
    // Nobody reads it: the agent it would go to once it can is the one suggested for access.
    return { agentId: null, blocked: { code: "no_agent", agentId: target.agentId } };
  };
  /**
   * Access given from an agent's dialog: the request starts with the agent suggested if it reads the extension now,
   * else with whichever does (read again: the list changed).
   */
  const startGranted = async (
    shown: AgentRunAsking,
    suggested: string | null,
    levelOf: (agentId: string) => string,
  ) => {
    if (suggested && levelOf(suggested) !== "none") {
      shown.handle.begin(suggested);
      return;
    }
    const pick = await pickRun(shown.request.agent, true);
    if (pick?.agentId && !pick.blocked) shown.handle.begin(pick.agentId);
  };
  // A screen of an extension that asks agents to work in place fetches the dialog once it is up: a press opens it at once.
  useEffect(() => {
    if (extension.capabilities.agentRuns) void loadAgentRunDialog();
  }, [extension.capabilities.agentRuns]);
  const runs = useRef(0);
  const [asking, setAsking] = useState<Asking | null>(null);
  // The question shown first, then the ones that came while it was open, in turn: a video's `end` can ask while the
  // person answers a press's question, and never takes its place (ADR 0275 §11).
  const queue = useRef<Asking[]>([]);
  const ask = (next: Asking) => {
    queue.current.push(next);
    if (queue.current.length === 1) setAsking(next);
  };
  /** Answers `shown`, the question on screen: a late close of one already answered answers nothing else. */
  const settle = (shown: Asking, respond: (a: Asking) => void) => {
    if (queue.current[0] !== shown) return;
    queue.current.shift();
    respond(shown);
    setAsking(queue.current[0] ?? null);
  };
  const answer = (shown: Asking, ok: boolean) => settle(shown, (a) => reply(a, ok));
  const choose = (shown: Asking, choice: AccessChoice) =>
    settle(shown, (a) => (a.kind === "access" ? a.resolve(choice) : reply(a, choice === "anyway")));
  // Questions still open when the screen goes or starts over (another view or its params, as Back or a link does; the
  // package updated; another language): answered no, so nothing waits on them, and an agent's work for the screen that
  // was stops (ADR 0275). The same moments restart the screen itself (`useAtoController`).
  const byName = Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const screenKey = [extension.id, extension.updatedAt, view, JSON.stringify(byName), i18n.language].join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it answers is whatever is queued then; it runs when the screen that asked goes.
  useEffect(
    () => () => {
      for (const open of queue.current.splice(0)) answerNo(open);
      setAsking(null);
      setGrantingRun(null);
    },
    [screenKey],
  );

  const platform: AtoPlatform = {
    locales: [i18n.language],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    // The workspace's, not the person's: every member reads the same amount the same way.
    currency: extension.currency,
    user: { id: me?.id ?? "", name: me?.name ?? "" },
    directory: {
      name: (id, agent) => (agent ? dir.anyAgent(id)?.name : dir.memberById.get(id)?.name) ?? null,
    },
    confirm: (request) => new Promise<boolean>((resolve) => ask({ kind: "confirm", request, resolve })),
    toast: (text, tone) => toast.show(text, tone === "danger" ? "error" : tone),
    failed: (_kind, error) => toast.show(extensionErrorText(t, error, i18n.language), "error"),
    openLink: (href) => {
      // An email or a phone number opens the person's own app, with nothing sent: no question first.
      if (isContactLink(href)) {
        window.location.assign(href);
        return;
      }
      if (!isWebAddress(href)) return;
      void new Promise<boolean>((resolve) => ask({ kind: "link", href, resolve })).then((ok) => {
        if (ok) window.open(href, "_blank", "noopener,noreferrer");
      });
    },
    copy: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        toast.show(t("extensions.screen.copied"));
      } catch {
        toast.show(t("extensions.screen.copyFailed"), "error");
      }
    },
    // The agent's conversation with the words in its field: the person reads them and sends them, or doesn't. Without a
    // name from the view, an agent that can read the extension; one that can't is said first, with a way to give access.
    ask: async ({ agent, text }) => {
      const named = agent ? (dir.agentById.get(agent) ?? dir.agentByHandle.get(agent.toLowerCase())) : undefined;
      if (agent && !named) {
        toast.show(t("extensions.screen.cantAsk"), "error");
        return false;
      }
      const writable = (id: string) => {
        const a = dir.agentById.get(id);
        return Boolean(a && mayAsk(org, a) && writesDm(org, a));
      };
      const loaded = readers.data ? readers : await readers.refetch();
      // Who can read it isn't known: saying an agent can't would be a guess.
      if (!loaded.data) {
        toast.show(t("extensions.screen.cantAsk"), "error");
        return false;
      }
      // Only agents the person may write to: the words go to their conversation.
      const candidates = loaded.data.filter((l) => writable(l.agentId));
      const target = askTarget({
        named: named?.id ?? null,
        // A page of an extension is no agent's conversation.
        current: null,
        rightHand: rightHandOf(dir.agents)?.id ?? null,
        levels: candidates.map((l) => ({ ...l, name: dir.agentById.get(l.agentId)?.name ?? "" })),
      });
      const who = target.agentId ? dir.agentById.get(target.agentId) : undefined;
      if (!who || !writable(who.id)) {
        toast.show(t("extensions.screen.cantAsk"), "error");
        return false;
      }
      // An extension that gives agents nothing can't be given to one: no question, the words go as they are.
      if (!target.hasAccess && extension.agentLevels.length > 0) {
        const mayGrant = can(org, "manage_agents") && managesAgent(who);
        const choice = await new Promise<AccessChoice>((resolve) =>
          ask({ kind: "access", agent: who.name, mayGrant, resolve }),
        );
        if (choice === "grant") setGranting({ agentId: who.id, text });
        if (choice !== "anyway") return false;
      }
      await openAsk(who.id, text);
      return true;
    },
    // The agent works in place in our dialog (ADR 0275): true once the person applied its answer. Without anyone to
    // take it the dialog still opens, saying why, with a way to give access.
    agentRun: async (request) => {
      const pick = await pickRun(request.agent);
      if (!pick) {
        toast.show(t("extensions.screen.cantAsk"), "error");
        return false;
      }
      const handle = createAgentRun(
        { api: api.extensions, connection, orgId: org.id, extensionId: extension.id },
        request,
        pick,
      );
      return new Promise<boolean>((resolve) => ask({ kind: "agentRun", id: ++runs.current, handle, request, resolve }));
    },
    navigate: onNavigate,
    back: onBack,
    fieldError: (problem: FieldProblem) => fieldProblemText(t, problem),
    systemLabel: (field) => t(`extensions.screen.system.${field}`),
    problemText: (problem) => problemText(t, i18n.language, problem),
  };

  const { frames } = useAtoController({ orgId: org.id, extension, view, params, platform, away: onPageAway });
  const [page, ...over] = frames;
  return (
    <CoverUrl.Provider value={coverUrl}>
      <PageFrame frame={page} title={title} lead={lead} tabs={tabs} fallbackTitle={extension.name} />
      {over.map((frame) =>
        frame.presentation === "dialog" ? (
          <DialogFrame key={frame.id} frame={frame} />
        ) : (
          <SheetFrame key={frame.id} frame={frame} />
        ),
      )}
      {asking?.kind === "access" ? (
        <NoAccessDialog asking={asking} extension={extension.name} onChoose={(choice) => choose(asking, choice)} />
      ) : asking?.kind === "agentRun" ? (
        <Suspense fallback={null}>
          <AgentRunDialog
            key={asking.id}
            handle={asking.handle}
            request={asking.request}
            extension={extension}
            onClose={() => answer(asking, false)}
            onApplied={(gone) => answer(asking, !gone)}
            onCopy={(text) => void platform.copy(text)}
            onGrant={(agentId) => setGrantingRun({ asking, agentId })}
            onContinued={(agentId, draft) => {
              answer(asking, false);
              if (draft) setDraftFor(`agent:${agentId}`, draft);
              void navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId: org.id, agentId } });
            }}
          />
        </Suspense>
      ) : (
        <AskDialog asking={asking} onAnswer={(ok) => asking && answer(asking, ok)} />
      )}
      {grantingRun && (
        <ExtensionAgentsDialog
          ext={extension}
          suggest={grantingRun.agentId ?? undefined}
          onClose={() => setGrantingRun(null)}
          // Access given: the same request starts, in the dialog under this one.
          onSaved={(levelOf) => {
            setGrantingRun(null);
            void startGranted(grantingRun.asking, grantingRun.agentId, levelOf);
          }}
        />
      )}
      {granting && (
        <ExtensionAgentsDialog
          ext={extension}
          suggest={granting.agentId}
          onClose={() => setGranting(null)}
          // Access given: the words go on to the agent, as the person asked before.
          onSaved={(levelOf) => {
            setGranting(null);
            if (levelOf(granting.agentId) !== "none") void openAsk(granting.agentId, granting.text);
          }}
        />
      )}
    </CoverUrl.Provider>
  );
}

/** The page frame: its title, line and buttons in the app's page header, the extension's pages under it. */
function PageFrame({
  frame,
  title: named,
  lead,
  tabs,
  fallbackTitle,
}: {
  frame: RFrame | undefined;
  title?: string | undefined;
  lead?: ReactNode;
  tabs?: ReactNode;
  fallbackTitle: string;
}) {
  const root = frame?.root ?? null;
  const page = root?.type === "Page" ? root : null;
  const title = named || page?.title || frame?.title || fallbackTitle;
  return (
    <div className="page page--list ext-page">
      <PageHeader
        title={title}
        meta={page?.subtitle ?? undefined}
        lead={lead}
        actions={page && page.actions.length > 0 ? <AtoNodes nodes={page.actions} /> : undefined}
      >
        {tabs}
      </PageHeader>
      <FrameBody frame={frame} />
    </div>
  );
}

function FrameBody({ frame }: { frame: RFrame | undefined }) {
  if (!frame || frame.loading) return <FrameSkeleton />;
  // The runtime's words are for developers: the person reads ours, with a way to try again.
  if (frame.error) return <ErrorState error={null} onRetry={frame.retry} />;
  const root = frame.root;
  if (!root) return null;
  return (
    <PageEmpty.Provider value={pageEmptyKey(frame)}>
      <div className="ext-stack ext-frame" data-gap="large">
        {root.type === "Page" ? <AtoNodes nodes={root.children} /> : <AtoNode node={root} />}
      </div>
    </PageEmpty.Provider>
  );
}

function FrameSkeleton() {
  const { t } = useTranslation();
  return (
    // The kit's loading group: a status for screen readers, shown only if loading lasts (no flash on a quick screen).
    <SkeletonGroup label={t("common.loadingList")} className="ext-skeleton">
      <Skeleton width="40%" height={20} />
      <Skeleton height={56} />
      <Skeleton height={56} />
      <Skeleton height={56} />
    </SkeletonGroup>
  );
}

/** A sheet: the side pane every panel uses (Esc and the scrim close it; a sheet over a sheet closes first). */
function SheetFrame({ frame }: { frame: RFrame }) {
  const { t } = useTranslation();
  useEscClose(frame.close);
  const root = frame.root;
  const page = root?.type === "Page" ? root : null;
  const title = page?.title || frame.title;
  return (
    <SidePanel label={title} onClose={frame.close} className="ext-panel">
      <header className="channel__header thread-head thread-head--panel ext-panel__head">
        <div className="thread-head__text">
          <h1 className="channel__title thread-title">
            <span className="thread-title__text">{title}</span>
          </h1>
          {page?.subtitle && <p className="ext-panel__sub">{page.subtitle}</p>}
        </div>
        {page && page.actions.length > 0 && (
          <div className="ext-actions">
            <AtoNodes nodes={page.actions} />
          </div>
        )}
        <Button size="sm" variant="ghost" iconOnly icon="close" aria-label={t("common.close")} onClick={frame.close} />
      </header>
      <div className="thread-panel__page ext-panel__body">
        <FrameBody frame={frame} />
      </div>
    </SidePanel>
  );
}

function DialogFrame({ frame }: { frame: RFrame }) {
  const { t } = useTranslation();
  const root = frame.root;
  const page = root?.type === "Page" ? root : null;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && frame.close()}
      title={page?.title || frame.title}
      description={page?.subtitle ?? undefined}
      closeLabel={t("common.close")}
      width={560}
    >
      <DialogBody className="ext-dialog">
        <FrameBody frame={frame} />
      </DialogBody>
      {page && page.actions.length > 0 && (
        <DialogFooter>
          <AtoNodes nodes={page.actions} />
        </DialogFooter>
      )}
    </Dialog>
  );
}

/**
 * What a screen asks the person: a confirmation (the package's question, or ours for what it does) and, before an
 * outside address opens, where it goes, whole.
 */
function AskDialog({ asking, onAnswer }: { asking: Asking | null; onAnswer: (ok: boolean) => void }) {
  const { t, i18n } = useTranslation();
  if (!asking || asking.kind === "access" || asking.kind === "agentRun") return null;
  if (asking.kind === "link") {
    const host = hostOf(asking.href);
    return (
      <Dialog
        open
        onOpenChange={(o) => !o && onAnswer(false)}
        title={t("extensions.screen.linkTitle", { host })}
        closeLabel={t("common.close")}
        width={480}
      >
        <DialogBody>
          <p className="ext-link-out">{asking.href}</p>
          <p className="small muted">{t("extensions.screen.linkText")}</p>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => onAnswer(false)}>{t("common.cancel")}</Button>
          <Button variant="primary" icon="external" onClick={() => onAnswer(true)}>
            {t("extensions.screen.linkOpen")}
          </Button>
        </DialogFooter>
      </Dialog>
    );
  }
  // The package's question, the sentence under it and its button's words; or ours, naming the record that goes.
  const words = confirmWords(t, i18n.language, asking.request);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onAnswer(false)}
      title={words.title}
      description={words.body ?? undefined}
      closeLabel={t("common.close")}
      width={440}
    >
      <DialogFooter>
        <Button onClick={() => onAnswer(false)}>{t("common.cancel")}</Button>
        <Button variant={words.danger ? "danger" : "primary"} onClick={() => onAnswer(true)}>
          {words.action}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * Before a screen's words go to an agent that can't read the extension: what that means, a way to give it access
 * (for who manages the agent), asking anyway, or not asking.
 */
function NoAccessDialog({
  asking,
  extension,
  onChoose,
}: {
  asking: Extract<Asking, { kind: "access" }>;
  extension: string;
  onChoose: (choice: AccessChoice) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onChoose("cancel")}
      title={t("extensions.screen.askNoAccess.title", { agent: asking.agent, name: extension })}
      description={t("extensions.screen.askNoAccess.text")}
      closeLabel={t("common.close")}
      width={480}
    >
      <DialogFooter>
        <Button onClick={() => onChoose("cancel")}>{t("common.cancel")}</Button>
        <Button variant={asking.mayGrant ? "default" : "primary"} onClick={() => onChoose("anyway")}>
          {t("extensions.screen.askNoAccess.anyway")}
        </Button>
        {asking.mayGrant && (
          <Button variant="primary" onClick={() => onChoose("grant")}>
            {t("extensions.screen.askNoAccess.grant")}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}
