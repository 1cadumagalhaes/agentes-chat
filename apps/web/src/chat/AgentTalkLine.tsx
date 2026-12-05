import { namesText } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import type { AgentTalkState } from "@agenteschat/client/lib/talk-line";
import { AvatarStack, agentGradient, cx, EventPill, Tip } from "@agenteschat/ui";
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { colorOf } from "@/components/Sky";
import { useDirectory } from "@/hooks/useDirectory";
import "./agent-talk.css";

/** How many faces each side of the line shows; the names say the rest. */
const FACES = 3;

/**
 * One agent asking another, the one way it shows in a conversation: "<faces> Theo asked Atlas", centred, with no
 * subject, place, time, preview or hairlines, and a state word only while it isn't done (`talk-line.ts`). The whole
 * line is one button: it opens the two agents' conversation (`onOpen`). `tip`: what the line leaves out (the question,
 * why it failed), on hover.
 */
export function AgentTalkLine({
  askers,
  asked,
  state,
  onOpen,
  pressed,
  expanded,
  tip,
  messageId,
  handoff,
  below,
}: {
  askers: readonly string[];
  asked: readonly string[];
  state: AgentTalkState | null;
  onOpen?: () => void;
  /** Its conversation is open over the page. */
  pressed?: boolean;
  /** It opens what it stands for under itself instead (an old question with no conversation of its own). */
  expanded?: boolean;
  tip?: string | null;
  messageId?: string;
  /** The hand-off it stands for: the bar over the composer leaves out what is on screen. */
  handoff?: string;
  below?: ReactNode;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const nameOf = (id: string) => dir.agentById.get(id)?.name ?? t("channel.unknownAgent");
  const from = askers.map(nameOf);
  const to = asked.map(nameOf);
  const only = to.length === 1 ? agentGrammar(to[0] ?? "") : null;
  const sentence = t(to.length > 1 ? "agentTalk.askedGroup" : "agentTalk.asked", {
    from: namesText(t, from, 2),
    to: namesText(t, to, 2),
    count: from.length,
    context: only?.context,
  });
  // A working word in the colour of the agent at work.
  const worker = dir.agentById.get(asked[0] ?? "");
  const tone =
    state?.tone === "working" && worker
      ? ({ "--agent-tone": agentGradient(colorOf(worker))[1] } as CSSProperties)
      : undefined;
  const faces = (ids: readonly string[], live: boolean) => (
    <AvatarStack>
      {ids.slice(0, FACES).map((id) => (
        <AgentAvatar
          key={id}
          agentId={id}
          size="xs"
          name={nameOf(id)}
          state={
            live && state?.tone === "waiting" ? "waiting" : live && state?.tone === "working" ? "thinking" : "idle"
          }
        />
      ))}
    </AvatarStack>
  );
  const words = state ? t(state.key as "chat.consultPair.asking", state.values) : null;
  const label = [sentence, words].filter(Boolean).join(", ");
  const open = onOpen && (
    <button
      type="button"
      className="talk-line__open"
      aria-label={label}
      aria-pressed={expanded === undefined ? pressed : undefined}
      aria-expanded={expanded}
      onClick={onOpen}
    >
      {sentence}
    </button>
  );
  const text = open ? (
    tip ? (
      <Tip button look="ac-msg__tip tm-tip" tip={tip}>
        {open}
      </Tip>
    ) : (
      open
    )
  ) : tip ? (
    <Tip look="ac-msg__tip tm-tip" tip={tip} tabIndex={0} aria-description={tip}>
      {sentence}
    </Tip>
  ) : (
    sentence
  );
  return (
    <EventPill
      variant="talk"
      className={cx("talk-line", onOpen && "talk-line--opens")}
      style={tone}
      data-message-id={messageId}
      data-handoff={handoff}
      mark={
        <>
          {faces(askers, false)}
          {faces(asked, true)}
        </>
      }
      state={words ? { label: words, tone: state?.tone ?? "working" } : undefined}
      below={below}
    >
      {text}
    </EventPill>
  );
}
