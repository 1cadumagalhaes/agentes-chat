import type { AgentsBulkResult } from "@agenteschat/client/lib/agents-bulk";
import { errorText } from "@agenteschat/client/lib/errors";
import { namesText } from "@agenteschat/client/lib/format";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { useDirectory } from "../shared/hooks";

/** Names in a sentence: the first three, then "e mais N". */
const SHOWN_NAMES = 3;

/**
 * Toasts for a change to many agents (the web's `bulk-toast`): the agents' names, the ones a change didn't reach with
 * why, and the toast's Desfazer, which puts every one back and says how it went.
 */
export function useBulkToast() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const dir = useDirectory();
  const names = (ids: readonly string[]) =>
    namesText(
      t,
      ids.map((id) => dir.agentById.get(id)?.name ?? ""),
      SHOWN_NAMES,
    );
  const failed = (ids: readonly string[], error: unknown, key: "failed" | "undoFailed") =>
    toast({
      title: t(`team.list.bulk.${key}`, { count: ids.length, names: names(ids) }),
      ...(error ? { subtitle: errorText(t, error, i18n.language) } : {}),
      icon: "x",
    });
  return {
    names,
    failed: (ids: readonly string[], error: unknown) => failed(ids, error, "failed"),
    undo: (run: () => Promise<AgentsBulkResult>) => ({
      label: t("agentGroups.undo"),
      onPress: () =>
        void run().then(
          (r) =>
            r.failed.length > 0
              ? failed(r.failed, r.error, "undoFailed")
              : toast({ title: t("team.list.bulk.undone"), icon: "undo" }),
          (e) => toast({ title: errorText(t, e, i18n.language), icon: "x" }),
        ),
    }),
  };
}
