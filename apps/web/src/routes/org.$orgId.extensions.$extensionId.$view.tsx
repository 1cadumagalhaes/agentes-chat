import { isKey, isScalar, type ViewParams } from "@agenteschat/ato";
import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { ExtensionPage } from "@/pages/ExtensionPage";

/** Past this, the address isn't a view's params but something else: the view opens without them. */
const MAX_PARAMS_CHARS = 2000;
/** As many as a view may declare (ADR 0275 §5). */
const MAX_PARAMS = 10;

/**
 * `?p=` holds the params a screen opened this view with: a small object of plain values (never a list or a record,
 * ADR 0275 §5) under names the language allows. Anything else is dropped whole, and the page keeps only the names the
 * view declares.
 */
function viewSearch(search: Record<string, unknown>): { p?: ViewParams } {
  let p = search.p;
  if (typeof p === "string") {
    try {
      p = JSON.parse(p);
    } catch {
      return {};
    }
  }
  if (!p || typeof p !== "object" || Array.isArray(p)) return {};
  const text = JSON.stringify(p);
  if (text.length > MAX_PARAMS_CHARS) return {};
  const entries = Object.entries(p);
  if (entries.length === 0 || entries.length > MAX_PARAMS) return {};
  if (!entries.every(([k, v]) => isKey(k) && isScalar(v))) return {};
  return { p: Object.fromEntries(entries) as ViewParams };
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
