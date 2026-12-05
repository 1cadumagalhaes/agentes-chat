/**
 * Ato (ADR 0275): the declarative language of agentes.chat extensions. One package, no dependencies, read the same
 * way by the server (to check and store a `.agentes` package, to serve its data and its agents' tools) and by the
 * apps (to draw its screens with the design system's own parts).
 */
export * from "./bundle";
export * from "./catalog";
export * from "./connections";
export * from "./content";
export * from "./expr";
export * from "./format";
export * from "./functions";
export * from "./i18n";
export * from "./ids";
export * from "./issues";
export * from "./limits";
export * from "./manifest";
export * from "./returns";
/** What a screen's `agent.run` hands the app (its runtime is `@agenteschat/ato/runtime`): types only. */
export type { AgentRunApplied, AgentRunRequest } from "./runtime";
export * from "./schema";
export * from "./text";
export * from "./tools";
export * from "./version";
export * from "./video";
export * from "./view";
