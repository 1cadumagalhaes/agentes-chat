import type { ViewParams } from "@agenteschat/ato";
import { type ExtensionDetail, useExtension } from "@agenteschat/client";
import { errorCode, isGone } from "@agenteschat/client/lib/errors";
import { paramsForView } from "@agenteschat/client/lib/extensions";
import { can } from "@agenteschat/client/lib/permissions";
import { Button, EmptyState, Icon, keepInStrip } from "@agenteschat/ui";
import { Link, useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AtoScreen } from "@/components/extensions/AtoScreen";
import { ErrorState, LoadingPage } from "@/components/Loading";
import { useOrg } from "@/components/org-context";

/**
 * An extension's page (ADR 0275 §8), `/org/{org}/extensions/{install}/{view}`: its title and its pages as the app's
 * own header and tabs, then the screen the package describes, run by `AtoScreen`. A view opened as a page by the screen
 * gets its own address (`?p=` holds its params), so Back and a shared link land on it. Without a view, the first page.
 */
export function ExtensionPage({
  extensionId,
  view,
  params,
}: {
  extensionId: string;
  view?: string;
  params?: ViewParams;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const query = useExtension(org.id, extensionId, i18n.language);
  const ext = query.data;
  const first = ext?.pages[0]?.view;
  useEffect(() => {
    if (view || !first) return;
    void navigate({
      to: "/org/$orgId/extensions/$extensionId/$view",
      params: { orgId: org.id, extensionId, view: first },
      replace: true,
    });
  }, [view, first, navigate, org.id, extensionId]);

  if (query.isLoading) return <LoadingPage />;
  if (!ext) {
    const gone = isGone(query.error) || errorCode(query.error) === "extension.not_found";
    return (
      <div className="page page--list">
        {gone ? (
          <EmptyState size="page" icon="puzzle" title={t("extensions.page.goneTitle")}>
            {t("extensions.page.gone")}
          </EmptyState>
        ) : (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        )}
      </div>
    );
  }
  if (ext.status !== "active") return <TurnedOff ext={ext} />;
  if (!view) return null;
  const spec = Object.hasOwn(ext.bundle.views, view) ? ext.bundle.views[view] : undefined;
  if (!spec) {
    return (
      <div className="page page--list">
        <EmptyState
          size="page"
          icon="puzzle"
          title={t("extensions.page.noViewTitle")}
          actions={
            first ? (
              <Button asChild>
                <Link
                  to="/org/$orgId/extensions/$extensionId/$view"
                  params={{ orgId: org.id, extensionId, view: first }}
                >
                  {t("extensions.page.toFirst", { name: ext.name })}
                </Link>
              </Button>
            ) : undefined
          }
        >
          {t("extensions.page.noView")}
        </EmptyState>
      </div>
    );
  }
  return <ExtensionView key={`${ext.id}:${view}`} ext={ext} view={view} params={params} declared={spec.params ?? []} />;
}

function ExtensionView({
  ext,
  view,
  params,
  declared,
}: {
  ext: ExtensionDetail;
  view: string;
  params: ViewParams | undefined;
  /** The names the view takes: an address can't hand it any other. */
  declared: readonly string[];
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const isPage = ext.pages.some((p) => p.view === view);
  const first = ext.pages[0]?.view;
  const taken = useMemo(() => paramsForView(params, declared), [params, declared]);
  // A strip too narrow for its pages scrolls sideways: the open page's tab is brought into it, as the kit's tabs do.
  const strip = useRef<HTMLElement>(null);
  const open = ext.pages.findIndex((p) => p.view === view);
  useLayoutEffect(() => {
    const list = strip.current;
    const tab = open < 0 ? null : list?.children[open];
    if (!list || !(tab instanceof HTMLElement)) return;
    return keepInStrip(list, tab);
  }, [open]);
  const go = (to: string, p: ViewParams) =>
    void navigate({
      to: "/org/$orgId/extensions/$extensionId/$view",
      params: { orgId: org.id, extensionId: ext.id, view: to },
      search: Object.keys(p).length > 0 ? { p } : {},
    });
  // Back where the person came from; opened from a link, the extension's first page.
  const back = () => {
    if (canGoBack) router.history.back();
    else if (first) go(first, {});
  };
  const tabs =
    isPage && ext.pages.length > 1 ? (
      <nav ref={strip} className="ac-tabs ext-tabs-row" aria-label={ext.name}>
        {ext.pages.map((p) => (
          <Link
            key={p.view}
            to="/org/$orgId/extensions/$extensionId/$view"
            params={{ orgId: org.id, extensionId: ext.id, view: p.view }}
            className="ac-tab"
            data-state={p.view === view ? "active" : "inactive"}
            aria-current={p.view === view ? "page" : undefined}
          >
            {p.label}
          </Link>
        ))}
      </nav>
    ) : undefined;
  const lead = isPage ? undefined : (
    <Button
      size="sm"
      variant="ghost"
      iconOnly
      icon="chevronLeft"
      aria-label={t("extensions.page.back")}
      onClick={back}
    />
  );
  return (
    <AtoScreen
      extension={ext}
      view={view}
      params={taken}
      // On its own pages the header says whose they are (the tabs name the page): two extensions can both have a
      // "Pipeline". A record's view keeps its own title, with the way back.
      title={isPage ? ext.name : undefined}
      lead={lead}
      tabs={tabs}
      onNavigate={go}
      onBack={back}
    />
  );
}

/** Turned off by who manages connectors: its screens and tools rest, its records stay. */
function TurnedOff({ ext }: { ext: ExtensionDetail }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  return (
    <div className="page page--list">
      <EmptyState
        size="page"
        icon="puzzle"
        title={t("extensions.page.offTitle", { name: ext.name })}
        actions={
          can(org, "manage_connectors") ? (
            <Button asChild>
              <Link to="/org/$orgId/settings/$section" params={{ orgId: org.id, section: "extensions" }}>
                <Icon name="settings" size={16} />
                {t("extensions.page.manage")}
              </Link>
            </Button>
          ) : undefined
        }
      >
        {t("extensions.page.off")}
      </EmptyState>
    </div>
  );
}
