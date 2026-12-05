import { useAiStatus } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { agentPlan } from "@agenteschat/client/lib/no-ai";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedList, GroupedRow } from "@/ui";
import { useDirectory, useMeId } from "../shared/hooks";
import { openConnectAi } from "./NoAiCard";

/**
 * As the web's `SignedOutLines`: the agents of `agentIds` whose own account is signed out, on an agent's page and on
 * its computer's. It can't think, or another account thinks for it meanwhile; whose account it is signs it in again
 * from the row, everyone else reads it.
 */
export function SignedOutRows({ agentIds }: { agentIds: readonly string[] }) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const status = useAiStatus(orgId);
  const dir = useDirectory();
  const meId = useMeId();
  const rows = (status.data?.agents ?? []).filter((a) => a.signedOut && agentIds.includes(a.agentId));
  if (rows.length === 0) return null;
  return (
    <GroupedList>
      {rows.map(({ agentId, signedOut }) => {
        if (!signedOut) return null;
        const agent = dir.agentById.get(agentId);
        const words = { ...agentGrammar(agent?.name ?? t("channel.unknownAgent")), account: signedOut.label };
        const mine = signedOut.ownerUserId === meId;
        return (
          <GroupedRow
            key={agentId}
            icon="bolt"
            label={
              signedOut.via
                ? t("noAi.signedOutVia", { ...words, via: signedOut.via })
                : t("noAi.signedOutAccount", words)
            }
            labelLines={3}
            {...(mine
              ? {
                  sub: t("agentPage.work.brain.signInAgain"),
                  chevron: true,
                  onPress: () => openConnectAi({ agentId, plan: agentPlan(agent) ?? undefined }),
                }
              : {})}
          />
        );
      })}
    </GroupedList>
  );
}
