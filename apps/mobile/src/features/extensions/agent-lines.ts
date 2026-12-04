import { useAgentExtensions, useExtensions, useSetAgentExtension } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { levelsOffered, levelTextKey } from "@agenteschat/client/lib/extensions";
import { useTranslation } from "react-i18next";
import { useOrgId } from "@/providers/org";
import { type IconName, useToast } from "@/ui";
import { pickLevel } from "../connectors/pick-level";
import { atoIcon } from "./logic";

/** An extension on an agent's page, among what it can use. */
export interface ExtensionLine {
  id: string;
  name: string;
  icon: IconName;
  /** Its level, in the words every access level goes by. */
  level: string;
  /** What that level lets it do, when it has one. */
  sub: string | null;
  /** Picks another level: for who decides for the agent. */
  onPress: (() => void) | null;
}

/**
 * The extensions that are on and give agents tools (ADR 0275 §7), each at this agent's level, as the web's agent page
 * lists them: who decides for it (its owner, who manages it) picks a level from those the extension's tables allow, and
 * the change saves on its own; anyone else sees only the ones it uses. The server checks who may, again.
 */
export function useAgentExtensionLines(
  agentId: string,
  agentName: string,
  decides: boolean,
  enabled = true,
): ExtensionLine[] {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const installs = useExtensions(orgId, i18n.language, enabled);
  const offered = (installs.data ?? []).filter((ext) => ext.status === "active" && ext.agentLevels.length > 0);
  const saved = useAgentExtensions(orgId, enabled && offered.length > 0 ? agentId : null);
  const set = useSetAgentExtension(orgId);
  if (!enabled || !saved.data) return [];
  const levels = saved.data;
  return offered.flatMap((ext): ExtensionLine[] => {
    const level = levels.find((x) => x.extensionId === ext.id)?.level ?? "none";
    // While a change is on its way the row shows it; a refusal puts the saved level back.
    const shown = set.isPending && set.variables?.extensionId === ext.id ? set.variables.level : level;
    if (!decides && shown === "none") return [];
    const pick = async () => {
      const picked = await pickLevel(t, ext.name, level, levelsOffered(ext, level));
      if (!picked || picked === level) return;
      set.mutate(
        { agentId, extensionId: ext.id, level: picked },
        {
          onSuccess: () =>
            toast({
              title: t("extensions.agent.saved", {
                agent: agentName,
                name: ext.name,
                level: t(`access.level.${picked}`),
              }),
              icon: "check",
            }),
          onError: (e) => toast({ title: errorText(t, e, i18n.language), icon: "x" }),
        },
      );
    };
    return [
      {
        id: ext.id,
        name: ext.name,
        icon: atoIcon(ext.icon),
        level: t(`access.level.${shown}`),
        // Its write level deletes too where a table lets agents delete, and then says so.
        sub: shown === "none" ? null : t(levelTextKey(shown, ext.agentDeletes), { name: ext.name }),
        onPress: decides && !set.isPending ? () => void pick() : null,
      },
    ];
  });
}
