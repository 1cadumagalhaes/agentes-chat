import {
  type ExtensionLevel,
  type ExtensionSummary,
  useExtensionAgents,
  useSetAgentExtension,
} from "@agenteschat/client";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { levelTextKey } from "@agenteschat/client/lib/extensions";
import { can } from "@agenteschat/client/lib/permissions";
import {
  AccessDialog,
  type AccessLevel,
  type AccessSubject,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
} from "@agenteschat/ui";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { extensionErrorText } from "./words";

type Granted = Exclude<ExtensionLevel, "none">;

/**
 * Which agents use an extension's tools, and at which level: the agents the person manages (the server checks each
 * one again). Changes are kept until Save, then sent one agent at a time; what failed says so and stays on the list.
 * `suggest` comes on the list already, at the level that reads (giving an agent access a screen asked for);
 * `onSaved` takes over from closing once everything saved, with each agent's level.
 */
export function ExtensionAgentsDialog({
  ext,
  suggest,
  onClose,
  onSaved,
}: {
  ext: ExtensionSummary;
  suggest?: string;
  onClose: () => void;
  onSaved?: (levelOf: (agentId: string) => ExtensionLevel) => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const toast = useToast();
  const saved = useExtensionAgents(org.id, ext.id);
  const set = useSetAgentExtension(org.id);
  const [draft, setDraft] = useState<ReadonlyMap<string, ExtensionLevel>>(() => {
    const reads = ext.agentLevels.includes("read") ? "read" : ext.agentLevels[0];
    const mine = can(org, "manage_agents") && managesAgent(dir.agentById.get(suggest ?? ""));
    return suggest && reads && mine ? new Map([[suggest, reads]]) : new Map();
  });
  const [saving, setSaving] = useState(false);
  const was = (agentId: string): ExtensionLevel => saved.data?.find((a) => a.agentId === agentId)?.level ?? "none";
  const now = (agentId: string) => draft.get(agentId) ?? was(agentId);
  // The levels the package's tables allow (ADR 0275 §7), in the words every access level goes by.
  const offered: AccessLevel<Granted>[] = ext.agentLevels.map((value) => ({
    value,
    label: t(`access.level.${value}`),
  }));
  const mayGrant = can(org, "manage_agents");
  const subjects: AccessSubject[] = dir.agents.map((a) => {
    const level = now(a.id);
    return {
      id: a.id,
      name: a.name,
      // On the list, what its level lets it do (deleting too where a table lets agents delete); off it, its role.
      detail: level === "none" ? a.role || undefined : t(levelTextKey(level, ext.agentDeletes), { name: ext.name }),
      lead: <AgentAvatar agent={a} size="sm" name={a.name} />,
    };
  });
  const manages = (id: string) => mayGrant && managesAgent(dir.agentById.get(id));
  // Agents with access the person doesn't manage aren't on the list: a line says how many, so none is a surprise.
  const others = (saved.data ?? []).filter((a) => !manages(a.agentId)).length;
  const save = async () => {
    const changes = [...draft].filter(([agentId, level]) => level !== was(agentId));
    if (changes.length === 0) return onClose();
    setSaving(true);
    const results = await Promise.allSettled(
      changes.map(([agentId, level]) => set.mutateAsync({ agentId, extensionId: ext.id, level })),
    );
    setSaving(false);
    const failed = results.findIndex((r) => r.status === "rejected");
    if (failed < 0) {
      toast.show(t("extensions.agents.saved", { name: ext.name }));
      return onSaved ? onSaved(now) : onClose();
    }
    // What went through is saved (the list refreshes); what didn't stays as the person left it, to try again.
    const kept = new Map(changes.filter((_, i) => results[i]?.status === "rejected"));
    setDraft(kept);
    const reason = results[failed];
    toast.show(extensionErrorText(t, reason?.status === "rejected" ? reason.reason : null, i18n.language), "error");
  };
  const title = t("extensions.agents.title", { name: ext.name });
  if (offered.length === 0)
    return (
      <Plain title={title} onClose={onClose}>
        <p className="muted">{t("extensions.agents.none")}</p>
      </Plain>
    );
  if (saved.isLoading)
    return (
      <Plain title={title} onClose={onClose}>
        <LoadingList count={3} />
      </Plain>
    );
  if (!saved.data)
    return (
      <Plain title={title} onClose={onClose}>
        <ErrorState error={saved.error} onRetry={() => void saved.refetch()} />
      </Plain>
    );
  return (
    <AccessDialog<Granted>
      title={title}
      description={t("extensions.agents.text")}
      note={others > 0 ? t("extensions.agents.others", { count: others }) : undefined}
      base={[]}
      subjects={subjects}
      levelOf={(s) => {
        const level = now(s.id);
        return level === "none" ? undefined : level;
      }}
      levelsFor={(s) => (manages(s.id) ? offered : [])}
      onLevelChange={(s, level) =>
        setDraft((d) => {
          const next = new Map(d);
          next.set(s.id, level ?? "none");
          return next;
        })
      }
      labels={{
        add: t("extensions.agents.add"),
        addList: t("extensions.agents.add"),
        addSearch: t("extensions.agents.addSearch"),
        noResults: t("extensions.agents.noMatch"),
        removeOf: (name) => t("common.removeName", { name }),
        levelOf: (name) => t("extensions.agents.levelOf", { name }),
        close: t("common.close"),
        cancel: t("common.cancel"),
        save: t("common.save"),
      }}
      readOnly={!mayGrant}
      saving={saving}
      onSave={() => void save()}
      onClose={onClose}
    />
  );
}

/** The same dialog before its list: loading, a failure to load, or a package that gives agents nothing. */
function Plain({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={title} closeLabel={t("common.close")} width={480}>
      <DialogBody>{children}</DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.close")}</Button>
      </DialogFooter>
    </Dialog>
  );
}
