import type { ViewParams } from "@agenteschat/ato";
import type { ConfirmRequest } from "@agenteschat/ato/runtime";
import { type AtoPlatform, type ExtensionDetail, useMe } from "@agenteschat/client";
import { mayAsk, writesDm } from "@agenteschat/client/lib/audience";
import { errorText } from "@agenteschat/client/lib/errors";
import { fieldProblemText, hostOf, isWebAddress } from "@agenteschat/client/lib/extensions";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useOrg } from "@/providers/org";
import { useToast } from "@/ui";
import { openPage } from "../ai/parts";
import { useOpenDm } from "../new/useOpenDm";
import { useDirectory } from "../shared/hooks";
import { copyText } from "../shared/parts";

/**
 * What an extension's screen gets from the phone (ADR 0275 §8), as the web's `AtoScreen` gives it: the person and their
 * language, names from the directory, the workspace's money, and the system's own alerts and our toasts. A link shows
 * its whole address before it opens in the app's browser; `ask` opens the agent's conversation with the words in its
 * field, for the person to send or not.
 */
export function useExtensionPlatform(
  extension: ExtensionDetail,
  go: { navigate: (view: string, params: ViewParams) => void; back: () => void },
): AtoPlatform {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const me = useMe().data?.user;
  const dir = useDirectory();
  const toast = useToast();
  const openDm = useOpenDm();
  return {
    locales: [i18n.language],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    // The workspace's, not the person's: every member reads the same amount the same way.
    currency: extension.currency,
    user: { id: me?.id ?? "", name: me?.name ?? "" },
    directory: {
      name: (id, agent) => (agent ? dir.anyAgent(id)?.name : dir.memberById.get(id)?.name) ?? null,
    },
    confirm: (request) => confirmOnPhone(t, request),
    // The toast's mark says its tone (`toastToneOf`): a failure's ×, a done check, a plain note's ⓘ.
    toast: (text, tone) =>
      toast({ title: text, icon: tone === "danger" ? "x" : tone === "success" ? "check" : "info" }),
    failed: (_kind, error) => toast({ title: errorText(t, error, i18n.language), icon: "x" }),
    openLink: (href) => {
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
    // The agent's conversation with the words in its field: the person reads them and sends them, or doesn't.
    ask: async ({ agent, text }) => {
      const wanted = agent?.toLowerCase();
      const named = wanted
        ? (dir.agentById.get(agent ?? "") ?? dir.agents.find((a) => a.handle?.toLowerCase() === wanted))
        : undefined;
      const who = named ?? (agent ? undefined : rightHandOf(dir.agents));
      if (!who || !mayAsk(org, who) || !writesDm(org, who)) {
        toast({ title: t("extensions.screen.cantAsk"), icon: "x" });
        return false;
      }
      openDm({ agentId: who.id }, { compose: true, text, push: true });
      return true;
    },
    navigate: go.navigate,
    back: go.back,
    fieldError: (problem) => fieldProblemText(t, problem),
    systemLabel: (field) => t(`extensions.screen.system.${field}`),
  };
}

/**
 * A screen's question in the system's alert: the package's own words, or ours for what it does ("Excluir Negócio?"),
 * with our buttons; any way out of it but the action is a no.
 */
function confirmOnPhone(t: TFunction, request: ConfirmRequest): Promise<boolean> {
  const title =
    request.text ??
    (request.op
      ? t(`extensions.screen.confirm.${request.op.verb}`, { item: request.op.item })
      : t("extensions.screen.confirm.generic"));
  const action =
    request.op?.verb === "delete" ? t("extensions.screen.confirm.deleteAction") : t("extensions.screen.confirm.action");
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      title,
      undefined,
      [
        { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
        { text: action, style: request.danger ? "destructive" : "default", onPress: () => resolve(true) },
      ],
      // Android: a tap outside the alert or the back button closes it, which is a no.
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
