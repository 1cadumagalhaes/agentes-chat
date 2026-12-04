import { type ExtensionSummary, useExtensions } from "@agenteschat/client";
import { Icon } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { atoIcon } from "./ato-icons";

/** The workspace's extensions with screens, on (ADR 0275 §8): each one a place of the sidebar, for every member. */
export function useSidebarExtensions(orgId: string): ExtensionSummary[] {
  const { i18n } = useTranslation();
  const list = useExtensions(orgId, i18n.language);
  return (list.data ?? []).filter((ext) => ext.status === "active" && ext.pages.length > 0);
}

/**
 * Each extension as a place: a row with its name in a list, or a tile of the team's column with its name in the tip.
 * The address opens its first page; the row stays lit on every page of it.
 */
export function ExtensionLinks({
  orgId,
  items,
  tile,
  rail,
}: {
  orgId: string;
  items: readonly ExtensionSummary[];
  tile?: boolean;
  /** The list folded to its icons: the name in the row's tip. */
  rail?: boolean;
}) {
  return items.map((ext) =>
    tile ? (
      <Link
        key={ext.id}
        to="/org/$orgId/extensions/$extensionId"
        params={{ orgId, extensionId: ext.id }}
        className="sidebar__tile"
        aria-label={ext.name}
      >
        <Icon name={atoIcon(ext.icon)} />
      </Link>
    ) : (
      <Link
        key={ext.id}
        to="/org/$orgId/extensions/$extensionId"
        params={{ orgId, extensionId: ext.id }}
        className="sidebar__item"
        title={rail ? ext.name : undefined}
      >
        <Icon name={atoIcon(ext.icon)} />
        <span className="sidebar__item-label">{ext.name}</span>
      </Link>
    ),
  );
}
