import { type ExtensionSummary, useAgentExtensions, useExtensions, useSetAgentExtension } from "@agenteschat/client";
import type { Level } from "@agenteschat/client/lib/access-levels";
import { levelsOffered, levelTextKey } from "@agenteschat/client/lib/extensions";
import { Card, Icon } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { LevelRow } from "@/components/AccessLevels";
import { atoIcon } from "@/components/extensions/ato-icons";
import { extensionErrorText } from "@/components/extensions/words";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { CardHead, useAgentEdit } from "./context";

/**
 * Tools and access → Extensions (ADR 0275 §7): one row per extension that is on and gives agents tools, at the
 * levels its tables allow. Each change saves on its own, outside the page's save bar, as a database's does; the tools
 * never come with "all tools" and an extension's sensitive operations still ask a person.
 */
export function ExtensionAccessCard() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { agent, can } = useAgentEdit();
  const installs = useExtensions(org.id, i18n.language);
  const offered = (installs.data ?? []).filter((ext) => ext.status === "active" && ext.agentLevels.length > 0);
  const saved = useAgentExtensions(org.id, offered.length > 0 ? agent.id : null);
  if (offered.length === 0) return null;
  return (
    <Card as="section" className="agp-card" aria-labelledby="ac-extensions">
      <CardHead id="ac-extensions" icon="puzzle" title={t("extensions.agent.title")} />
      <ul className="level-list" aria-label={t("extensions.agent.title")}>
        {offered.map((ext) => (
          <ExtensionRowAccess
            key={ext.id}
            ext={ext}
            level={saved.data?.find((x) => x.extensionId === ext.id)?.level ?? "none"}
            loading={saved.isLoading}
            editable={can("levels")}
          />
        ))}
      </ul>
    </Card>
  );
}

function ExtensionRowAccess({
  ext,
  level,
  loading,
  editable,
}: {
  ext: ExtensionSummary;
  level: Level;
  loading: boolean;
  editable: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { agent } = useAgentEdit();
  const toast = useToast();
  const set = useSetAgentExtension(org.id);
  // While a change is on its way, the row shows it; a refusal puts the saved level back.
  const shown = set.isPending && set.variables ? set.variables.level : level;
  // The outside services its tools reach at the level shown (ADR 0276 §7.5): a read's host at Read, a write's too at
  // Read and write; at none, every host its tools would reach, so granting a level says where the agent will go.
  const hosts =
    shown === "read" ? ext.agentHosts.read : [...new Set([...ext.agentHosts.read, ...ext.agentHosts.write])].sort();
  const writes = shown === "write" && ext.agentHosts.write.length > 0;
  const list = (items: string[]) =>
    new Intl.ListFormat(i18n.language, { style: "long", type: "conjunction" }).format(items);
  const change = (next: Level) =>
    set.mutate(
      { agentId: agent.id, extensionId: ext.id, level: next },
      {
        onSuccess: () =>
          toast.show(
            t("extensions.agent.saved", { agent: agent.name, name: ext.name, level: t(`access.level.${next}`) }),
          ),
        onError: (err) => toast.show(extensionErrorText(t, err, i18n.language), "error"),
      },
    );
  return (
    <LevelRow
      // The tile the built-in areas' rows use, with the extension's mark from our own icon set.
      icon={
        <span className="connector-icon connector-icon--mono" aria-hidden="true">
          <Icon name={atoIcon(ext.icon)} />
        </span>
      }
      name={ext.name}
      // Its write level deletes too where a table lets agents delete (ADR 0275 §7), and then says so.
      hint={shown === "none" ? undefined : t(levelTextKey(shown, ext.agentDeletes), { name: ext.name })}
      extra={
        hosts.length > 0 ? (
          <span className="level-row__reaches ac-iconline">
            <Icon name="globe" size={14} />
            <span>
              {t(shown === "none" ? "extensions.agent.toolsReach" : "extensions.agent.reaches", { hosts: list(hosts) })}
              {writes && ` ${t("extensions.agent.reachesWrites")}`}
            </span>
          </span>
        ) : undefined
      }
      levels={levelsOffered(ext, level)}
      value={shown}
      onChange={editable && !loading && !set.isPending ? change : undefined}
      locked={!editable || loading}
    />
  );
}
