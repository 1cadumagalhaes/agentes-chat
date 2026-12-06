import type { ViewParams } from "@agenteschat/ato";
import type { ConfirmRequest } from "@agenteschat/ato/runtime";
import {
  type AgentRunPick,
  type AtoPlatform,
  agentRunPick,
  createAgentRun,
  type ExtensionDetail,
  useApi,
  useExtensionAgents,
  useMe,
} from "@agenteschat/client";
import { managesAgent, mayAsk, writesDm } from "@agenteschat/client/lib/audience";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  askTarget,
  confirmWords,
  fieldProblemText,
  hostOf,
  isContactLink,
  isWebAddress,
  problemText,
} from "@agenteschat/client/lib/extensions";
import { can } from "@agenteschat/client/lib/permissions";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import type { TFunction } from "i18next";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Alert, type AlertButton, Linking } from "react-native";
import { useOrg } from "@/providers/org";
import { useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { openPage } from "../ai/parts";
import { useOpenDm } from "../new/useOpenDm";
import { useConnection, useDirectory } from "../shared/hooks";
import { copyText } from "../shared/parts";
import { holdRun } from "./agent-run-store";
import { holdAsk } from "./held-ask";
import { agentRunHref, askCandidates, grantHref } from "./logic";

/**
 * What an extension's screen gets from the phone (ADR 0275 §8), as the web's `AtoScreen` gives it: the person and their
 * language, names from the directory, the workspace's money, and the system's own alerts and our toasts. A link shows
 * its whole address before it opens in the app's browser; `ask` opens the conversation of an agent that can read the
 * extension's records (`askTarget`) with the words in its field, for the person to send or not. An agent that can't
 * read them yet is said first, and "Give access" opens the extension's agents screen with it on the list, whose Save
 * goes on to that conversation with the same words. `agentRun` opens the agent's sheet over the screen
 * (`AgentRunSheet`), its work held in memory by a key (`agent-run-store.ts`) and closed with the screen (`owner`, the
 * running screen's session).
 */
export function useExtensionPlatform(
  extension: ExtensionDetail,
  go: { navigate: (view: string, params: ViewParams) => void; back: () => void },
  owner: string,
): AtoPlatform {
  const { t, i18n } = useTranslation();
  const { org, orgId } = useOrg();
  const api = useApi();
  const connection = useConnection();
  const me = useMe().data?.user;
  const dir = useDirectory();
  const toast = useToast();
  const openDm = useOpenDm();
  // Which agents can read its records: only asked for when its screens ask agents anything.
  const access = useExtensionAgents(
    orgId,
    extension.capabilities.ask || extension.capabilities.agentRuns ? extension.id : null,
  );
  /**
   * Who an agent's work in place goes to, as the web picks it (`agentRunPick`, by the "ask" rules): the agent the screen
   * names, else one that reads the extension, only among agents the person may ask. Before anything starts the person
   * learns that nobody can take it, or not the agent named, with a way to give access. Null when who reads it isn't
   * known (the list didn't load). The server checks it all again.
   */
  const pickRun = async (agent: string | null, fresh = false): Promise<AgentRunPick | null> => {
    const wanted = agent?.toLowerCase();
    const input = {
      wanted: agent,
      named: agent
        ? (dir.agentById.get(agent) ?? dir.agents.find((a) => a.handle?.toLowerCase() === wanted))
        : undefined,
      talks: can(org, "talk_to_agents"),
      asks: (id: string) => {
        const a = dir.agentById.get(id);
        return Boolean(a && mayAsk(org, a));
      },
      rightHand: rightHandOf(dir.agents)?.id ?? null,
    };
    // Who can't ask, or not the agent named, hears it before who reads the extension is even read.
    const early = agentRunPick({ ...input, levels: null });
    if (early) return early;
    const loaded = access.data && !fresh ? access : await access.refetch();
    if (!loaded.data) return null;
    return agentRunPick({ ...input, levels: askCandidates(loaded.data, dir.agentById, () => true) });
  };
  // Read again once access was given, with what the app knows then.
  const latestPick = useRef(pickRun);
  latestPick.current = pickRun;
  return {
    locales: [i18n.language],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    // The workspace's, not the person's: every member reads the same amount the same way.
    currency: extension.currency,
    user: { id: me?.id ?? "", name: me?.name ?? "" },
    directory: {
      name: (id, agent) => (agent ? dir.anyAgent(id)?.name : dir.memberById.get(id)?.name) ?? null,
    },
    confirm: (request) => confirmOnPhone(t, i18n.language, request),
    // The toast's mark says its tone (`toastToneOf`): a failure's ×, a done check, a plain note's ⓘ.
    toast: (text, tone) =>
      toast({ title: text, icon: tone === "danger" ? "x" : tone === "success" ? "check" : "info" }),
    failed: (_kind, error) => toast({ title: errorText(t, error, i18n.language), icon: "x" }),
    openLink: (href) => {
      // An email or a phone number opens the person's own app, with nothing sent: no question first.
      if (isContactLink(href)) {
        void Linking.openURL(href).catch(() => undefined);
        return;
      }
      if (!isWebAddress(href)) return;
      Alert.alert(
        t("extensions.screen.linkTitle", { host: hostOf(href) }),
        `${href}\n\n${t("extensions.screen.linkText")}`,
        [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("extensions.screen.linkOpen"), onPress: () => openPage(href) },
        ],
      );
    },
    copy: async (text) => {
      const copied = await copyText(text, {
        confirm: () => toast({ title: t("extensions.screen.copied"), icon: "check" }),
      });
      if (!copied) toast({ title: t("extensions.screen.copyFailed"), icon: "x" });
    },
    // The agent's conversation with the words in its field: the person reads them and sends them, or doesn't. With no
    // agent named, one that can read the extension's records gets them; when none can, the person hears it first.
    ask: async ({ agent, text }) => {
      const wanted = agent?.toLowerCase();
      const named = wanted
        ? (dir.agentById.get(agent ?? "") ?? dir.agents.find((a) => a.handle?.toLowerCase() === wanted))
        : undefined;
      const cant = () => {
        toast({ title: t("extensions.screen.cantAsk"), icon: "x" });
        return false;
      };
      if (agent && !named) return cant();
      const loaded = access.data ? access : await access.refetch();
      // Who can read it isn't known: saying an agent can't would be a guess.
      if (!loaded.data) return cant();
      const levels = askCandidates(loaded.data, dir.agentById, (a) => mayAsk(org, a) && writesDm(org, a));
      const target = askTarget({
        named: named?.id ?? null,
        current: null,
        rightHand: rightHandOf(dir.agents)?.id ?? null,
        levels,
      });
      const who = target.agentId ? dir.agentById.get(target.agentId) : undefined;
      if (!who || !mayAsk(org, who) || !writesDm(org, who)) return cant();
      // An extension that gives agents nothing can't be given to one: no question, the words go as they are.
      if (!target.hasAccess && extension.agentLevels.length > 0) {
        // Giving it access opens the extension's agents screen with it on the list; the words wait for its Save there.
        const grant =
          can(org, "manage_agents") && managesAgent(who)
            ? () => {
                holdAsk({ extensionId: extension.id, agentId: who.id, text });
                router.push(grantHref(extension.id, who.id));
              }
            : null;
        if (!(await askWithoutAccess(t, { agent: who.name, name: extension.name }, grant))) return false;
      }
      openDm({ agentId: who.id }, { compose: true, text, push: true });
      return true;
    },
    // The agent works in place in its sheet over the screen (ADR 0275): true once the person applied its answer. With
    // nobody to take it the sheet still opens, saying why, with a way to give access.
    agentRun: async (request) => {
      const pick = await pickRun(request.agent);
      // Only a failed read of who reads the extension leaves no pick: nothing was refused, it can be tried again.
      if (!pick) {
        toast({ title: t("common.loadFailed"), icon: "x" });
        return false;
      }
      const handle = createAgentRun(
        { api: api.extensions, connection, orgId, extensionId: extension.id },
        request,
        pick,
      );
      return new Promise<boolean>((settle) => {
        const key = holdRun({
          owner,
          extension: { id: extension.id, name: extension.name, agentLevels: extension.agentLevels },
          handle,
          request,
          repick: () => latestPick.current(request.agent, true),
          settle,
        });
        router.push(agentRunHref(key));
      });
    },
    navigate: go.navigate,
    back: go.back,
    fieldError: (problem) => fieldProblemText(t, problem),
    systemLabel: (field) => t(`extensions.screen.system.${field}`),
    problemText: (problem) => problemText(t, i18n.language, problem),
  };
}

/**
 * A screen's question in the system's alert (`confirmWords`): the package's own words, or ours for what it does
 * ("Delete deal?", the record's name under it), its button in red when it takes something away; any way out of it
 * but the action is a no.
 */
function confirmOnPhone(t: TFunction, locale: string, request: ConfirmRequest): Promise<boolean> {
  const { title, body, action, danger } = confirmWords(t, locale, request);
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      title,
      body ?? undefined,
      [
        { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
        { text: action, style: danger ? "destructive" : "default", onPress: () => resolve(true) },
      ],
      // Android: a tap outside the alert or the back button closes it, which is a no.
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/**
 * The agent a screen's words go to can't read the extension's records yet: the person may give it access (`grant`,
 * only for who may: the words don't go now, they go on once its access saves), ask anyway, or not. Any way out of it
 * is a no.
 */
function askWithoutAccess(
  t: TFunction,
  words: { agent: string; name: string },
  grant: (() => void) | null,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const buttons: AlertButton[] = [
      { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
      ...(grant
        ? [
            {
              text: t("extensions.screen.askNoAccess.grant"),
              onPress: () => {
                resolve(false);
                grant();
              },
            },
          ]
        : []),
      { text: t("extensions.screen.askNoAccess.anyway"), onPress: () => resolve(true) },
    ];
    Alert.alert(
      t("extensions.screen.askNoAccess.title", { agent: words.agent, name: words.name }),
      t("extensions.screen.askNoAccess.text"),
      buttons,
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
