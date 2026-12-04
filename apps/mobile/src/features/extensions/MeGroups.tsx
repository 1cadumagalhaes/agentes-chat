import { useExtensions } from "@agenteschat/client";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { useOrgId } from "@/providers/org";
import { GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { router } from "@/ui/navigation";
import { atoIcon, extensionHref } from "./logic";

/**
 * The workspace's extensions in You (ADR 0275 §8), as the web's sidebar lists them: one group per extension that is
 * on, named by it, its pages as rows that push them. Every member's: installing one is for who manages connectors, its
 * screens are the team's. Nothing while the list loads or when none is on.
 */
export function ExtensionGroups() {
  const { i18n } = useTranslation();
  const orgId = useOrgId();
  const list = useExtensions(orgId, i18n.language);
  const shown = (list.data ?? []).filter((ext) => ext.status === "active" && ext.pages.length > 0);
  return shown.map((ext) => (
    <Fragment key={ext.id}>
      <GroupedHeader>{ext.name}</GroupedHeader>
      <GroupedList>
        {ext.pages.map((page) => (
          <GroupedRow
            key={page.view}
            icon={atoIcon(page.icon, atoIcon(ext.icon))}
            label={page.label}
            chevron
            onPress={() => router.push(extensionHref(ext.id, page.view, {}, page.label))}
          />
        ))}
      </GroupedList>
    </Fragment>
  ));
}
