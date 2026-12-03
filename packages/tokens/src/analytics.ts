/**
 * What the apps may say to product analytics (ADR 0274): the onboarding's steps, sent as pages, and the events, each by
 * name. One list for the apps that send them and the server that takes them (`POST /api/app/events` refuses any other),
 * so a collector's dashboards can be set up from it.
 */

/** The steps of a flow, sent as pages: a funnel reads them in order. */
export const ANALYTICS_PAGES = [
  "/onboarding/purpose",
  "/onboarding/name",
  "/onboarding/area",
  "/onboarding/agent",
  "/onboarding/plan",
  "/onboarding/ai",
  "/onboarding/jev",
  "/onboarding/celebrate",
  "/member-onboarding/area",
  "/member-onboarding/agent",
  "/member-onboarding/ai",
  "/welcome",
] as const;

export type AnalyticsPage = (typeof ANALYTICS_PAGES)[number];

/** Every event the apps send. */
export const ANALYTICS_EVENTS = [
  "onboarding_started",
  "onboarding_area_picked",
  "onboarding_agent_created",
  "onboarding_app_connect",
  "onboarding_agent_done",
  "onboarding_checkout_opened",
  "onboarding_plan_skipped",
  "onboarding_ai_connected",
  "onboarding_ai_skipped",
  "onboarding_finished",
  "member_onboarding_started",
  "member_onboarding_finished",
  "welcome_tour_done",
] as const;

export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[number];

/** An event's properties: ids, counts and choices only, never words someone typed. */
export type AnalyticsProps = Record<string, string | number | boolean>;

/** What one request from an app may carry: more waits for the next one. */
export const ANALYTICS_BATCH_MAX = 50;
/** An event's properties, at most. */
export const ANALYTICS_PROPS_MAX = 20;
/** A property's text, at most: ids and choices, never anything long. */
export const ANALYTICS_PROP_TEXT_MAX = 200;
