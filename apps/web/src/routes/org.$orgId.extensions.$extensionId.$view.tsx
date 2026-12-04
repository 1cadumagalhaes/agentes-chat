import type { ViewParams } from "@agenteschat/ato";
import { viewParamsOf } from "@agenteschat/client/lib/extensions";
import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { ExtensionPage } from "@/pages/ExtensionPage";

/** `?p=` holds the params a screen opened this view with (`viewParamsOf`: plain values, or nothing at all). */
function viewSearch(search: Record<string, unknown>): { p?: ViewParams } {
  const p = viewParamsOf(search.p);
  return p ? { p } : {};
}

/** One view of an installed extension (ADR 0275 §8): one of its pages, or a view a screen opened as a page. */
export const Route = createFileRoute("/org/$orgId/extensions/$extensionId/$view")({
  validateSearch: viewSearch,
  component: function ExtensionViewRoute() {
    const { extensionId, view } = Route.useParams();
    const { p } = Route.useSearch();
    return (
      <Main>
        <ExtensionPage key={extensionId} extensionId={extensionId} view={view} params={p} />
      </Main>
    );
  },
});
