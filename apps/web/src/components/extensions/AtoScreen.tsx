import type { FieldProblem, ViewParams } from "@agenteschat/ato";
import type { ConfirmRequest, RFrame } from "@agenteschat/ato/runtime";
import { type AtoPlatform, type ExtensionDetail, useAtoController, useMe } from "@agenteschat/client";
import { mayAsk, writesDm } from "@agenteschat/client/lib/audience";
import { setDraftFor } from "@agenteschat/client/lib/drafts";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { Button, Dialog, DialogBody, DialogFooter, PageHeader, Skeleton, SkeletonGroup } from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { SidePanel } from "@/components/SidePanel";
import { useDirectory } from "@/hooks/useDirectory";
import { useEscClose } from "@/hooks/useEscClose";
import { useToast } from "@/lib/toast";
import { AtoNode, AtoNodes } from "./AtoView";
import { extensionErrorText, fieldProblemText } from "./words";
import "@/components/threads/threads.css";
import "./extensions.css";

/**
 * One view of an installed extension, running (ADR 0275 §8): the page in the main column under the app's own header,
 * each sheet it opens in the side panel every pane uses, each dialog in our dialog. The host is this app: the person and
 * their language, names from the directory, our confirmations (in our words when the package wrote none), our toasts,
 * and a link or a message to an agent only after the person sees it.
 */

type Asking =
  | { kind: "confirm"; request: ConfirmRequest; resolve: (ok: boolean) => void }
  | { kind: "link"; href: string; resolve: (ok: boolean) => void };

/** Only plain web addresses leave the app (the runtime refuses the rest, `safeUrl`): checked again at the door. */
const isWebAddress = (href: string) => /^https?:\/\/[^\s]+$/i.test(href);

export function AtoScreen({
  extension,
  view,
  params,
  lead,
  tabs,
  onNavigate,
  onBack,
}: {
  extension: ExtensionDetail;
  view: string;
  params: ViewParams;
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
  const [asking, setAsking] = useState<Asking | null>(null);
  const pending = useRef<Asking | null>(null);
  const ask = (next: Asking) => {
    pending.current?.resolve(false);
    pending.current = next;
    setAsking(next);
  };
  const answer = (ok: boolean) => {
    pending.current?.resolve(ok);
    pending.current = null;
    setAsking(null);
  };
  // A question still open when the screen goes: answered no, so nothing waits on it.
  useEffect(() => () => pending.current?.resolve(false), []);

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
    // The agent's conversation with the words in its field: the person reads them and sends them, or doesn't.
    ask: async ({ agent, text }) => {
      const named = agent ? (dir.agentById.get(agent) ?? dir.agentByHandle.get(agent.toLowerCase())) : undefined;
      const who = named ?? (agent ? undefined : rightHandOf(dir.agents));
      if (!who || !mayAsk(org, who) || !writesDm(org, who)) {
        toast.show(t("extensions.screen.cantAsk"), "error");
        return false;
      }
      setDraftFor(`agent:${who.id}`, text);
      await navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId: org.id, agentId: who.id } });
      return true;
    },
    navigate: onNavigate,
    back: onBack,
    fieldError: (problem: FieldProblem) => fieldProblemText(t, problem),
    systemLabel: (field) => t(`extensions.screen.system.${field}`),
  };

  const { frames } = useAtoController({ orgId: org.id, extension, view, params, platform });
  const [page, ...over] = frames;
  return (
    <>
      <PageFrame frame={page} lead={lead} tabs={tabs} fallbackTitle={extension.name} />
      {over.map((frame) =>
        frame.presentation === "dialog" ? (
          <DialogFrame key={frame.id} frame={frame} />
        ) : (
          <SheetFrame key={frame.id} frame={frame} />
        ),
      )}
      <AskDialog asking={asking} onAnswer={answer} />
    </>
  );
}

/** The page frame: its title, line and buttons in the app's page header, the extension's pages under it. */
function PageFrame({
  frame,
  lead,
  tabs,
  fallbackTitle,
}: {
  frame: RFrame | undefined;
  lead?: ReactNode;
  tabs?: ReactNode;
  fallbackTitle: string;
}) {
  const root = frame?.root ?? null;
  const page = root?.type === "Page" ? root : null;
  const title = page?.title || frame?.title || fallbackTitle;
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
    <div className="ext-stack ext-frame" data-gap="large">
      {root.type === "Page" ? <AtoNodes nodes={root.children} /> : <AtoNode node={root} />}
    </div>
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
      <header className="channel__header thread-head thread-head--panel">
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
  const { t } = useTranslation();
  if (!asking) return null;
  if (asking.kind === "link") {
    let host = asking.href;
    try {
      host = new URL(asking.href).host;
    } catch {
      // Shown whole below either way.
    }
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
  const { request } = asking;
  const title =
    request.text ??
    (request.op
      ? t(`extensions.screen.confirm.${request.op.verb}`, { item: request.op.item })
      : t("extensions.screen.confirm.generic"));
  return (
    <Dialog open onOpenChange={(o) => !o && onAnswer(false)} title={title} closeLabel={t("common.close")} width={440}>
      <DialogFooter>
        <Button onClick={() => onAnswer(false)}>{t("common.cancel")}</Button>
        <Button variant={request.danger ? "danger" : "primary"} onClick={() => onAnswer(true)}>
          {request.op?.verb === "delete"
            ? t("extensions.screen.confirm.deleteAction")
            : t("extensions.screen.confirm.action")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
