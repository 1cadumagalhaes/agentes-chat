import type { ViewParams } from "@agenteschat/ato";
import type { RFrame, RNode } from "@agenteschat/ato/runtime";
import { type ExtensionDetail, type OnAppAway, useAtoController, useExtension } from "@agenteschat/client";
import { errorCode, isGone } from "@agenteschat/client/lib/errors";
import { pageEmptyKey, paramsForView } from "@agenteschat/client/lib/extensions";
import { can } from "@agenteschat/client/lib/permissions";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppState, StyleSheet, View } from "react-native";
import { useOrg, useOrgId } from "@/providers/org";
import {
  Button,
  EmptyState,
  GROUPED_ROW,
  type HeaderAction,
  type IconName,
  SheetScreen,
  SkeletonList,
  sfSymbolOf,
  Text,
} from "@/ui";
import { goBack, router } from "@/ui/navigation";
import { SheetHeader } from "../new/parts";
import { SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import type { HeaderWordAction } from "../shared/parts";
import { AtoBlocks, AtoNode, openMenu, PageEmpty } from "./AtoNodes";
import { CoverExtension } from "./AtoVideo";
import { closeRunsOf } from "./agent-run-store";
import { barOf, extensionHref, holdsFields, nextToPresent, routeOfFrame } from "./logic";
import { useExtensionPlatform } from "./platform";
import {
  type ExtensionSession,
  endSession,
  newSessionId,
  openSession,
  sessionOf,
  useSession,
  useSessionFrames,
} from "./session";
import { whenAppAway } from "./video";

/**
 * An extension's screens on the phone (ADR 0275 §8). A view is a pushed screen of its own (`/extension/<install>/<view>`,
 * its params in `?p=` as the web's address has them), under a large title as every list of the app, its buttons in the
 * bar. What it opens over itself is the phone's own: a sheet is a screen pushed over it (the system's back and the edge
 * swipe close it), a dialog the system's sheet, and anything over a dialog a sheet over that one. The page's screen runs
 * the view and shares it by a session's id with the screens over it (`session.ts`); each screen presents the frame right
 * over its own, and leaves once its frame is closed.
 */

const frameHref = (session: string, frame: RFrame, as: "push" | "sheet") =>
  ({
    pathname: as === "push" ? "/extension-sheet/[frame]" : "/extension-dialog/[frame]",
    params: { frame: frame.id, s: session },
  }) as const;

/** The app leaving the foreground: each video of the running view saves where it is (ADR 0275 §11). */
const onAppAway: OnAppAway = (then) => whenAppAway(AppState, then);

// ── The page ──────────────────────────────────────────────────────────────────────────────────────────────────────

export function ExtensionPageScreen({
  id,
  view,
  params,
  title,
}: {
  id: string;
  /** Null: the extension's first page. */
  view: string | null;
  params: ViewParams | null;
  /** The page's name while it loads, when the link knew it. */
  title: string | null;
}) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const query = useExtension(orgId, id, i18n.language);
  const ext = query.data;
  const waiting = title ?? "";
  if (query.isLoading)
    return (
      <SettingsPage largeTitle title={waiting}>
        <SkeletonList rows={4} />
      </SettingsPage>
    );
  if (!ext) {
    const gone = isGone(query.error) || errorCode(query.error) === "extension.not_found";
    return (
      <SettingsPage largeTitle title={waiting}>
        {gone ? (
          <EmptyState
            size="panel"
            icon="puzzle"
            title={t("extensions.page.goneTitle")}
            subtitle={t("extensions.page.gone")}
          />
        ) : (
          <LoadFailed onRetry={() => void query.refetch()} />
        )}
      </SettingsPage>
    );
  }
  if (ext.status !== "active")
    return (
      <SettingsPage largeTitle title={ext.name}>
        <EmptyState
          size="panel"
          icon="puzzle"
          title={t("extensions.page.offTitle", { name: ext.name })}
          subtitle={t("extensions.page.off")}
          {...(can(org, "manage_connectors")
            ? {
                action: (
                  <Button
                    variant="secondary"
                    size="sm"
                    label={t("extensions.page.manage")}
                    onPress={() => router.push("/settings/extensions")}
                  />
                ),
              }
            : {})}
        />
      </SettingsPage>
    );
  const first = ext.pages[0]?.view ?? null;
  const shown = view ?? first;
  const spec = shown && Object.hasOwn(ext.bundle.views, shown) ? ext.bundle.views[shown] : undefined;
  if (!shown || !spec)
    return (
      <SettingsPage largeTitle title={ext.name}>
        <EmptyState
          size="panel"
          icon="puzzle"
          title={t("extensions.page.noViewTitle")}
          subtitle={t("extensions.page.noView")}
          {...(first
            ? {
                action: (
                  <Button
                    variant="secondary"
                    size="sm"
                    label={t("extensions.page.toFirst", { name: ext.name })}
                    onPress={() => router.replace(extensionHref(ext.id, first))}
                  />
                ),
              }
            : {})}
        />
      </SettingsPage>
    );
  return (
    <RunningView
      ext={ext}
      view={shown}
      params={paramsForView(params, spec.params ?? [])}
      fallbackTitle={title ?? ext.pages.find((p) => p.view === shown)?.label ?? ext.name}
    />
  );
}

/** The view running: its page here, the frames over it as screens of their own. */
function RunningView({
  ext,
  view,
  params,
  fallbackTitle,
}: {
  ext: ExtensionDetail;
  view: string;
  params: ViewParams;
  fallbackTitle: string;
}) {
  const orgId = useOrgId();
  const [sessionId] = useState(newSessionId);
  const platform = useExtensionPlatform(
    ext,
    {
      navigate: (to, p) => {
        const go = () => router.push(extensionHref(ext.id, to, p));
        const session = sessionOf(sessionId);
        const over = session?.controller.getSnapshot()[1];
        if (!session || !over) return go();
        // From a sheet or a dialog: they close first, and the view opens once the page is in front again.
        session.queued = go;
        over.close();
      },
      back: () => goBack(),
    },
    sessionId,
  );
  const { controller, frames } = useAtoController({ orgId, extension: ext, view, params, platform, away: onAppAway });
  useEffect(() => {
    if (!controller) return;
    openSession(sessionId, controller, ext.id);
    return () => {
      endSession(sessionId, controller);
      // An agent still working for this screen stops with it: nothing is left to take its answer.
      closeRunsOf(sessionId);
    };
  }, [sessionId, controller, ext.id]);
  const session = useSession(sessionId);
  const focused = useIsFocused();
  usePresentOver(session, frames, 0, focused);
  // In front again with nothing over it: what a sheet or a dialog opened goes now.
  useEffect(() => {
    if (!focused || !session?.queued || frames.length > 1) return;
    const go = session.queued;
    session.queued = null;
    go();
  }, [focused, session, frames.length]);

  const frame = frames[0];
  const root = frame?.root ?? null;
  const page = root?.type === "Page" ? root : null;
  const bar = useBar(page?.actions ?? NO_NODES);
  return (
    <SettingsPage
      largeTitle
      keyboard={holdsFields(root)}
      title={page?.title || frame?.title || fallbackTitle}
      {...(bar.action ? { action: bar.action } : {})}
      {...(bar.actions.length > 0 ? { actions: bar.actions } : {})}
      {...(frame ? { onRefresh: frame.refresh } : {})}
    >
      {page?.subtitle ? (
        <Text variant="subhead" tone="muted" style={styles.subtitle}>
          {page.subtitle}
        </Text>
      ) : null}
      <FrameBody frame={frame} inline={bar.inline} extensionId={ext.id} />
    </SettingsPage>
  );
}

const NO_NODES: readonly RNode[] = [];

// ── Sheets and dialogs ────────────────────────────────────────────────────────────────────────────────────────────

/** A frame's screen: its session's frame by id, and the last one it showed while it leaves. */
function useOwnFrame(sessionId: string, frameId: string) {
  const session = useSession(sessionId);
  const frames = useSessionFrames(session);
  const own = frames.findIndex((f) => f.id === frameId);
  const frame = own >= 0 ? frames[own] : undefined;
  const last = useRef<RFrame | null>(null);
  if (frame) last.current = frame;
  const focused = useIsFocused();
  usePresentOver(session, frames, own, focused);
  // Its frame closed (a "close", a save, the page gone): the screen leaves, once it is in front, so the screens over it
  // go first, each in turn.
  const left = useRef(false);
  useEffect(() => {
    if (frame || !focused || left.current) return;
    left.current = true;
    goBack();
  }, [frame, focused]);
  // The screen going (the system's back, the edge swipe, the sheet pulled down) closes its frame and those over it;
  // one closed already stays closed.
  useEffect(() => () => last.current?.close(), []);
  return frame ?? last.current;
}

/** A sheet over the page: a pushed screen with the frame's title in the bar and its buttons beside it. */
export function ExtensionSheetScreen({ sessionId, frameId }: { sessionId: string; frameId: string }) {
  const frame = useOwnFrame(sessionId, frameId);
  const root = frame?.root ?? null;
  const page = root?.type === "Page" ? root : null;
  const bar = useBar(page?.actions ?? NO_NODES);
  return (
    <SettingsPage
      title={page?.title || frame?.title || ""}
      {...(page?.subtitle ? { subtitle: page.subtitle } : {})}
      {...(bar.action ? { action: bar.action } : {})}
      {...(bar.actions.length > 0 ? { actions: bar.actions } : {})}
      toolbar={holdsFields(root)}
      {...(frame ? { onRefresh: frame.refresh } : {})}
    >
      <FrameBody
        frame={frame ?? undefined}
        inline={bar.inline}
        extensionId={sessionOf(sessionId)?.extensionId ?? null}
      />
    </SettingsPage>
  );
}

/** A dialog: the system's sheet sized to it, its title in the sheet's bar and its buttons under it, wide. */
export function ExtensionDialogScreen({ sessionId, frameId }: { sessionId: string; frameId: string }) {
  const frame = useOwnFrame(sessionId, frameId);
  const root = frame?.root ?? null;
  const page = root?.type === "Page" ? root : null;
  return (
    <SheetScreen fit>
      <SheetHeader title={page?.title || frame?.title || ""} />
      {page?.subtitle ? (
        <Text variant="subhead" tone="muted" style={styles.subtitle}>
          {page.subtitle}
        </Text>
      ) : null}
      <FrameBody frame={frame ?? undefined} inline={NO_NODES} extensionId={sessionOf(sessionId)?.extensionId ?? null} />
      {page && page.actions.length > 0 ? <DialogActions nodes={page.actions} /> : null}
    </SheetScreen>
  );
}

/** A dialog's buttons one under the other, as wide as the sheet, the main one first. */
function DialogActions({ nodes }: { nodes: readonly RNode[] }) {
  const main = nodes.find((n) => n.type === "Button" && n.variant === "primary");
  const ordered = main ? [main, ...nodes.filter((n) => n !== main)] : [...nodes];
  return (
    <View style={styles.dialogActions}>
      {ordered.map((n) =>
        n.type === "Button" ? (
          <Button
            key={n.key}
            variant={n.variant === "primary" ? "primary" : "secondary"}
            danger={n.variant === "danger"}
            wide
            wrap
            label={n.label}
            onPress={n.press}
            disabled={n.disabled || n.busy}
            loading={n.busy}
          />
        ) : (
          <AtoNode key={n.key} node={n} />
        ),
      )}
    </View>
  );
}

/**
 * The frame right over the one at `own`, once, as a screen of its own: pushed over this one, or the system's sheet for
 * a dialog and for anything over a dialog. Only while this screen is in front: the screen over it presents the next.
 */
function usePresentOver(session: ExtensionSession | null, frames: readonly RFrame[], own: number, focused: boolean) {
  const next = session && own >= 0 ? nextToPresent(frames, own, session.presented) : null;
  const as = next ? routeOfFrame(frames, own + 1) : null;
  useEffect(() => {
    if (!session || !next || !as || !focused) return;
    session.presented.add(next.id);
    router.push(frameHref(session.id, next, as));
  }, [session, next, as, focused]);
}

// ── The frame's content ───────────────────────────────────────────────────────────────────────────────────────────

function FrameBody({
  frame,
  inline,
  extensionId,
}: {
  frame: RFrame | undefined;
  inline: readonly RNode[];
  /** Whose screen it is, for its videos' cover pictures. */
  extensionId: string | null;
}) {
  if (!frame || frame.loading) return <SkeletonList rows={4} />;
  // The runtime's words are for developers: the person reads ours, with a way to try again.
  if (frame.error) return <LoadFailed onRetry={frame.retry} />;
  const root = frame.root;
  if (!root) return null;
  return (
    <CoverExtension.Provider value={extensionId}>
      {/* An Empty that is the screen's only content is its whole-screen empty state; any other is a line. */}
      <PageEmpty.Provider value={inline.length === 0 ? pageEmptyKey(frame) : null}>
        <AtoBlocks nodes={root.type === "Page" ? [...inline, ...root.children] : [root]} gap="large" />
      </PageEmpty.Provider>
    </CoverExtension.Provider>
  );
}

/**
 * The page's buttons in the bar (`barOf`): the main one as its icon, or as its words when it names none; every other
 * button and each menu's choices in "…", the system's menu when each has an icon, the app's list of actions otherwise.
 */
function useBar(nodes: readonly RNode[]): {
  action: HeaderWordAction | null;
  actions: HeaderAction[];
  inline: RNode[];
} {
  const { t } = useTranslation();
  const bar = barOf(nodes);
  const actions: HeaderAction[] = [];
  let action: HeaderWordAction | null = null;
  const main = bar.main;
  if (main?.icon)
    actions.push({
      icon: main.icon,
      sf: sfSymbolOf(main.icon) ?? "ellipsis",
      label: main.label,
      onPress: main.press,
      disabled: main.disabled,
    });
  else if (main) action = { label: main.label, onPress: main.press, disabled: main.disabled, opens: true };
  const more = bar.more.filter((i) => !i.disabled);
  if (more.length > 0) {
    const label = t("extensions.screen.more");
    const icons = more.every((i) => i.icon !== null);
    actions.push({
      icon: "more",
      sf: "ellipsis",
      label,
      onPress: () => openMenu(label, more, t("common.cancel")),
      ...(icons
        ? {
            menu: more.map((i) => {
              const icon = i.icon as IconName;
              return {
                label: i.label,
                icon,
                sf: sfSymbolOf(icon) ?? "ellipsis",
                onPress: i.press,
                ...(i.danger ? { destructive: true } : {}),
              };
            }),
          }
        : {}),
    });
  }
  return { action, actions, inline: bar.inline };
}

const styles = StyleSheet.create({
  subtitle: { paddingHorizontal: GROUPED_ROW.padX, paddingBottom: 8 },
  dialogActions: { gap: 8, paddingTop: 16 },
});
