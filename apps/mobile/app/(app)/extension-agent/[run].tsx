import { useLocalSearchParams } from "expo-router";
import { AgentRunSheet } from "@/features/extensions/AgentRunSheet";

/**
 * An agent working in place on an extension's screen (ADR 0275): the system's sheet, fitted to it (presentation set in
 * `_layout`). `run` is the work's key in memory (`agent-run-store.ts`), never its words, so a link can't put any in it;
 * a key the app doesn't hold closes the sheet at once.
 */
export default function ExtensionAgentRunRoute() {
  const { run } = useLocalSearchParams<{ run?: string }>();
  return <AgentRunSheet key={run ?? ""} runKey={run ?? ""} />;
}
