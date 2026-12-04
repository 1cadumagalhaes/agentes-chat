import {
  type ExtensionLevel,
  type ExtensionSummary,
  useExtensionAgents,
  useExtensions,
  useRemoveExtension,
  useSetAgentExtension,
  useSetExtensionStatus,
} from "@agenteschat/client";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { settingsFrozen } from "@agenteschat/client/lib/deletion";
import { errorText } from "@agenteschat/client/lib/errors";
import { extensionsSettingsUrl, levelsOffered, levelTextKey } from "@agenteschat/client/lib/extensions";
import { can } from "@agenteschat/client/lib/permissions";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { serverUrl } from "@/lib/server";
import { useOrg } from "@/providers/org";
import {
  Button,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { openPage } from "../ai/parts";
import { pickLevel } from "../connectors/pick-level";
import { type ActionChoice, chooseAction, confirmAction, SettingsPage } from "../settings/parts";
import { AgentFace } from "../shared/Face";
import { LoadFailed, useEmptyLook } from "../shared/FirstUse";
import { useDirectory } from "../shared/hooks";
import { errorHaptic, Loaded, successHaptic } from "../shared/parts";
import { atoIcon, extensionHref } from "./logic";

/**
 * Settings › Extensions (ADR 0275 §8), for who manages connectors, as the web's: the workspace's `.agentes`
 * packages, each with who publishes it, its version and whether it is signed; its actions (open it, choose its agents,
 * update, turn off or on, remove) from the row. Installing and updating open the web's page in the app's browser: a
 * package's review (what it may do, its tables, its key) is read on a page made for it, as the integrations' apps are.
 */
export function ExtensionsScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { orgId, org } = useOrg();
  const look = useEmptyLook();
  const list = useExtensions(orgId, i18n.language);
  const status = useSetExtensionStatus(orgId);
  const remove = useRemoveExtension(orgId);
  const title = t("settings.section.extensions");
  // The list follows the install through the workspace's events (`applyExtensionEvent`); pulling asks again.
  const onWeb = () => openPage(extensionsSettingsUrl(serverUrl(), orgId));
  if (!list.data) {
    return (
      <SettingsPage title={title}>
        {list.isError ? <LoadFailed onRetry={() => void list.refetch()} /> : <SkeletonList rows={3} />}
      </SettingsPage>
    );
  }
  const failed = (err: unknown) => {
    errorHaptic();
    toast({ title: errorText(t, err, i18n.language), icon: "x" });
  };
  // Giving agents its tools is for who manages agents; the server checks each agent again.
  const mayGrant = can(org, "manage_agents");
  const turn = (ext: ExtensionSummary, on: boolean) =>
    status.mutate(
      { extensionId: ext.id, status: on ? "active" : "disabled", locale: i18n.language },
      {
        onSuccess: () => {
          successHaptic();
          toast({
            title: t(on ? "extensions.settings.turnedOn" : "extensions.settings.turnedOff", { name: ext.name }),
            icon: "check",
          });
        },
        onError: failed,
      },
    );
  const act = (ext: ExtensionSummary) => {
    const on = ext.status === "active";
    const first = ext.pages[0];
    const choices: ActionChoice[] = [
      ...(on && first
        ? [
            {
              label: t("extensions.page.toFirst", { name: ext.name }),
              onPress: () => router.push(extensionHref(ext.id, first.view, {}, first.label)),
            },
          ]
        : []),
      ...(on && mayGrant && ext.agentLevels.length > 0
        ? [
            {
              label: t("extensions.settings.chooseAgents"),
              onPress: () => router.push({ pathname: "/settings/extensions/[id]", params: { id: ext.id } }),
            },
          ]
        : []),
      { label: t("extensions.settings.update"), onPress: onWeb },
      on
        ? { label: t("extensions.settings.turnOff"), onPress: () => turn(ext, false) }
        : { label: t("extensions.settings.turnOn"), onPress: () => turn(ext, true) },
      {
        label: t("extensions.settings.remove"),
        destructive: true,
        // Its records and every agent's access go with it; turning it off is the way to keep them, said here.
        onPress: () =>
          confirmAction({
            title: t("extensions.settings.removeTitle", { name: ext.name }),
            text: t("extensions.settings.removeText"),
            action: t("extensions.settings.removeAction"),
            cancel: t("common.cancel"),
            onConfirm: () =>
              remove.mutate(ext.id, {
                onSuccess: () => {
                  successHaptic();
                  toast({ title: t("extensions.settings.removed", { name: ext.name }), icon: "check" });
                },
                onError: failed,
              }),
          }),
      },
    ];
    chooseAction(t("extensions.settings.actions", { name: ext.name }), choices, t("common.cancel"));
  };
  const items = list.data;
  // A row whose change is on its way waits for it: one change at a time per package.
  const busyWith = (ext: ExtensionSummary) =>
    (status.isPending && status.variables?.extensionId === ext.id) || (remove.isPending && remove.variables === ext.id);
  return (
    <SettingsPage title={title} frozen={settingsFrozen(org, "connectors")} onRefresh={() => list.refetch()}>
      <Loaded>
        {items.length === 0 ? (
          <EmptyState
            size="panel"
            agent={look}
            title={t("extensions.settings.emptyTitle")}
            subtitle={t("extensions.settings.empty")}
            action={<Button variant="primary" label={t("extensions.settings.install")} onPress={onWeb} />}
          />
        ) : (
          <>
            <GroupedFooter>{t("settings.sectionText.extensions")}</GroupedFooter>
            <GroupedList>
              <GroupedRow icon="plus" label={t("extensions.settings.install")} chevron onPress={onWeb} />
            </GroupedList>
            <GroupedHeader>{title}</GroupedHeader>
            <GroupedList>
              {items.map((ext) => (
                <GroupedRow
                  key={ext.id}
                  icon={atoIcon(ext.icon)}
                  label={ext.name}
                  belowText={factsOf(t, ext)}
                  // Off is said in its row; its records are kept (the toast said so when it was turned off).
                  {...(ext.status === "active" ? {} : { value: t("extensions.settings.off") })}
                  faint={ext.status !== "active"}
                  more
                  disabled={busyWith(ext)}
                  onPress={() => act(ext)}
                />
              ))}
            </GroupedList>
          </>
        )}
      </Loaded>
    </SettingsPage>
  );
}

/** Who publishes it, its version, and whether its publisher signed it, in one line as the web's. */
function factsOf(t: TFunction, ext: ExtensionSummary) {
  return [
    ext.publisher.name,
    t("extensions.review.version", { version: ext.version }),
    ext.signed ? t("extensions.settings.signed") : t("extensions.settings.unsigned"),
  ].join(" · ");
}

/**
 * The agents that use an extension's tools (ADR 0275 §7), as the phone lists who uses a connection: the agents this
 * person manages, one row each with its face, the level as the row's value, a tap on it picking another from those the
 * package's tables allow; each change saves on its own (the server checks the agent again). The agents with access
 * that someone else manages are counted under the list, so none is a surprise.
 */
export function ExtensionAgentsScreen({ extensionId }: { extensionId: string }) {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const dir = useDirectory();
  const list = useExtensions(orgId, i18n.language);
  const saved = useExtensionAgents(orgId, extensionId);
  const ext = list.data?.find((x) => x.id === extensionId);
  const title = ext ? t("extensions.agents.title", { name: ext.name }) : t("settings.section.extensions");
  if (!list.data || (ext && ext.agentLevels.length > 0 && !saved.data)) {
    const failed = list.isError || saved.isError;
    return (
      <SettingsPage title={title}>
        {failed ? (
          <LoadFailed onRetry={() => void Promise.all([list.refetch(), saved.refetch()])} />
        ) : (
          <SkeletonList rows={4} />
        )}
      </SettingsPage>
    );
  }
  if (!ext)
    return (
      <SettingsPage title={title}>
        <EmptyState size="panel" title={t("extensions.page.goneTitle")} subtitle={t("extensions.page.gone")} />
      </SettingsPage>
    );
  if (ext.agentLevels.length === 0)
    return (
      <SettingsPage title={title}>
        <GroupedFooter>{t("extensions.agents.none")}</GroupedFooter>
      </SettingsPage>
    );
  const levels = saved.data ?? [];
  const levelOf = (agentId: string): ExtensionLevel => levels.find((x) => x.agentId === agentId)?.level ?? "none";
  const mayGrant = can(org, "manage_agents");
  // Who may grant sees the agents they manage, each one changeable; anyone else (a link from elsewhere) reads who uses it.
  const rows = mayGrant
    ? dir.agents.filter((a) => managesAgent(a))
    : dir.agents.filter((a) => levelOf(a.id) !== "none");
  const listed = new Set(rows.map((a) => a.id));
  const others = levels.filter((x) => x.level !== "none" && !listed.has(x.agentId)).length;
  return (
    <SettingsPage title={title} frozen={settingsFrozen(org, "connectors")} onRefresh={() => saved.refetch()}>
      <Loaded>
        <GroupedFooter>{t("extensions.agents.text")}</GroupedFooter>
        {rows.length > 0 ? (
          <GroupedList>
            {rows.map((a) => (
              <ExtensionAgentRow
                key={a.id}
                ext={ext}
                agentId={a.id}
                name={a.name}
                role={a.role ?? ""}
                level={levelOf(a.id)}
                changes={mayGrant}
              />
            ))}
          </GroupedList>
        ) : null}
        {others > 0 ? <GroupedFooter>{t("extensions.agents.others", { count: others })}</GroupedFooter> : null}
      </Loaded>
    </SettingsPage>
  );
}

function ExtensionAgentRow({
  ext,
  agentId,
  name,
  role,
  level,
  changes,
}: {
  ext: ExtensionSummary;
  agentId: string;
  name: string;
  role: string;
  level: ExtensionLevel;
  changes: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { orgId } = useOrg();
  const toast = useToast();
  const set = useSetAgentExtension(orgId);
  // The level on its way shows in the row until the list has it; a refusal puts the saved one back.
  const [saving, setSaving] = useState<ExtensionLevel | null>(null);
  const shown = saving ?? level;
  const choose = async () => {
    const picked = await pickLevel(t, t("extensions.agents.levelOf", { name }), shown, levelsOffered(ext, level));
    if (!picked || picked === shown) return;
    setSaving(picked);
    try {
      await set.mutateAsync({ agentId, extensionId: ext.id, level: picked });
      successHaptic();
      toast({
        title: t("extensions.agent.saved", { agent: name, name: ext.name, level: t(`access.level.${picked}`) }),
        icon: "check",
      });
    } catch (err) {
      errorHaptic();
      toast({ title: errorText(t, err, i18n.language), icon: "x" });
    } finally {
      setSaving(null);
    }
  };
  // With access, what its level lets it do (deleting too where a table lets agents delete); without, its role.
  const sub = shown === "none" ? role : t(levelTextKey(shown, ext.agentDeletes), { name: ext.name });
  return (
    <GroupedRow
      leading={<AgentFace agentId={agentId} size={36} live={false} />}
      label={name}
      {...(sub ? { sub, subLines: 0 } : {})}
      value={t(`access.level.${shown}`)}
      // The value changes in its row, through the app's picker: its mark, not a chevron to a screen.
      menu={changes}
      disabled={saving !== null}
      {...(changes ? { onPress: () => void choose() } : {})}
    />
  );
}
