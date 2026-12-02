import { type Agent, useComputer, useSetAgentOwnMcp } from "@agenteschat/client";
import { ownMcpLocked } from "@agenteschat/client/lib/computer";
import { errorText } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useTranslation } from "react-i18next";
import { GroupedHeader, GroupedList, GroupedRow, useToast } from "@/ui";
import { useOrgId } from "../shared/hooks";
import { errorHaptic } from "../shared/parts";

/**
 * The web's "Usar seus servidores MCP" on the phone: only whoever connected the agent's computer gets it (the server
 * sends it to nobody else), saved at once. Blocked now, the line under it says why and it can still go off.
 */
export function OwnMcpSection({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const toast = useToast();
  const orgId = useOrgId();
  const pc = useComputer(orgId, agent.id);
  const set = useSetAgentOwnMcp(orgId, agent.id);
  const value = pc.data?.ownMcp;
  const target = pc.data?.target;
  if (!value || target?.kind !== "machine") return null;
  const machine = target.name;
  const title = t("agentPage.computer.ownMcp.title");
  return (
    <>
      <GroupedHeader>{t("computer.title", agentGrammar(agent.name))}</GroupedHeader>
      <GroupedList>
        <GroupedRow
          icon="plug"
          label={title}
          labelLines={2}
          hint={{
            name: t("common.about", { label: title }),
            text: t("agentPage.computer.ownMcp.hint", { machine, name: agent.name }),
          }}
          {...(value.blocked
            ? { sub: t(`agentPage.computer.ownMcp.blocked.${value.blocked}`, { machine }), subLines: 3 }
            : {})}
          toggle={value.on}
          disabled={set.isPending || ownMcpLocked(value)}
          onPress={() =>
            set.mutate(!value.on, {
              onError: (err) => {
                errorHaptic();
                toast({ title: errorText(t, err), icon: "x" });
              },
            })
          }
        />
      </GroupedList>
    </>
  );
}
