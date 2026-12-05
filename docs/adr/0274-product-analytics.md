# 0274. Product analytics through this server to one collector, on by default, with the person's switch

- Status: Accepted
- Date: 2026-12-03
- Code: names `packages/tokens/src/analytics.ts` (`ANALYTICS_EVENTS`, `ANALYTICS_PAGES`, the batch limits); config
  `packages/config/src/schema.ts` (`ANALYTICS_API_URL`, `ANALYTICS_API_KEY`, `ANALYTICS_VISITOR_COOKIE`), `index.ts`
  (`productAnalyticsOf`); the apps' controller `packages/client/src/lib/analytics.ts` (`createAnalytics`) and its call
  (`account.sendEvents`, `keepalive`); web `apps/web/src/lib/analytics/index.ts` (`analytics`, `useAnalyticsSwitch`)
  and `root.ts` (`useAnalytics`, which loads the controller only where the server collects), the note
  `pages/onboarding/UsageNote.tsx`, the switch in `components/AccountSettings.tsx`; queue and job
  `packages/engine/src/product-events.ts` (`productEvent`, `firstIn`, `queueAppEvents`,
  `sendProductEvents`, job `product_analytics.track`); sender `packages/adapters/src/product-analytics.ts`
  (`createProductAnalyticsSender`, `AnalyticsCall`); routes `apps/server/src/routes/app/account.ts` (`auth-config`'s
  `productAnalytics`, `me`'s `productAnalytics`, `PUT /me/product-analytics`, `POST /me/events`); column
  `users.product_analytics` (migration 0397); tests `packages/client/test/analytics-lib.test.ts`,
  `packages/adapters/test/product-analytics.test.ts`, `packages/engine/test/product-events.test.ts`,
  `apps/server/test/product-analytics.test.ts`, `packages/config/src/index.test.ts`

## Context

Whoever runs a server (the Cloud first) had no way to see where new people stop in the onboarding or which first steps
(an app connected, a skill added, an AI account, a computer, a teammate) come before a workspace keeps going. The
installation's usage report (ADR 0060 §5, `TELEMETRY`) answers another question, how many installations run and how
big they are, and must stay what it is: counts per installation, nothing about a person. Product analytics is about
people, so it needs its own switch, its own consent and nothing in common with that report.

Where the events end up is a choice of whoever runs the server, and a self-host must be able to send to its own
collector or to none. A payments integration on the collector's side finds the person by the address they pay with, so
the person has to be known there by their e-mail too. And a browser that loads someone else's analytics code hands that
code the page, its cookies and the person's clicks, and is cut off by content blockers.

## Decision

1. **The apps tell this server; this server alone tells the collector.** An app says what the person did with
   `POST /api/app/me/events` (a batch of `page` and `track` calls, by the names of `@agenteschat/tokens/analytics`; any
   other name is refused), on its own origin and session. No app talks to the collector or loads any analytics code but
   its own few lines. The server queues the batch on the outbox and sends it from the `product_analytics.track` job,
   with the workspaces' own events (below), as one JSON batch in the Segment spec's shape (`{ batch: [...] }` of
   `identify`, `track` and `page` calls, each with its `messageId`) to `ANALYTICS_API_URL`, with `ANALYTICS_API_KEY` as
   the bearer. One format and no provider list: a collector that takes it, or a relay of the installation's own in front
   of any other, is the whole integration.
2. **Off unless the operator names a collector.** `ANALYTICS_API_URL` unset: nothing is queued or sent, `auth-config`'s
   `productAnalytics` is false, and the apps neither say it nor show the switch. The key is the server's alone; the apps
   only learn that it is on. Independent of `TELEMETRY`: either can be on without the other.
3. **On by default for each person, said once, turned off in two places.** `users.product_analytics` is true for every
   account. The onboarding's first step (the workspace's and the member's) says it in one line, with Turn off; Settings
   › Your account keeps the switch. Nowhere else: not on the sign-in or sign-up pages, not on every step. The switch
   belongs to the account and holds on every device. Turned off, the app drops what waits at once (before the server
   answers), the route queues nothing more, and the job drops what was already queued for them.
4. **What goes is small on purpose.** Every call names the person by their account id. `identify` adds their e-mail
   (so the collector's payments integration can match them) and language, never their name, and goes before the first
   events this process sends about them, and again when either changes; each call repeats them in `context.traits`, so a
   collector that keeps no state still has them. Pages are the onboarding's steps; events are closed lists
   (`ANALYTICS_EVENTS`, `ProductEvent`) with properties that are ids, counts and choices, never text anyone typed. An
   app's calls carry its user agent. Nothing leaves before sign-in.
5. **A visit before sign-up can join the account.** With `ANALYTICS_VISITOR_COOKIE`, the route reads that cookie (a
   website on the same domain set it with its visitor's id) and the calls carry it as `anonymousId`.
6. **The apps hold a little and send together.** `createAnalytics` keeps calls (up to 100) until both the server's
   answer and the person are known, then sends them in batches every 10 s, at once when 50 wait, and as the page hides
   (`keepalive`, not counted as a write a reload would cut). A batch that didn't get through goes again after a backoff
   (30 s, doubling up to 5 min); another account on the same device drops what the one before left. The app's clock
   stands only when it is near the server's (within 24 hours behind and 5 minutes ahead). The web's first load carries
   none of it: the controller loads with the screens that say something, and at the root only where the server
   collects.
7. **The workspaces' events go through the outbox, never in a request.** `productEvent` queues after the thing it
   describes (a failure to queue is swallowed); with no collector at boot nothing is queued (`enableProductEvents`).
   `once` keys an event (a member joining a workspace counts once); `first` adds a workspace's first of its kind
   (`first_connector_connected`, `first_skill_added`, …), queued once per workspace through the outbox's dedupe key and
   read after the thing was made, removed ones counted. The job checks the person's switch when it sends; a collector's
   refusal for good (a 4xx other than 408 and 429) is dropped, anything else retried.

## Consequences

- An installation picks its collector with env vars alone, with no code of the collector's in the repository or the
  apps; the Cloud does the same (ADR 0002).
- A self-host that sets nothing sends nothing.
- What a browser-side tracker would see by itself (time on a page, scrolling, the visitor's network address) isn't
  there: only the steps and events the apps name.
- The privacy policy has to say that the app records use with the account's e-mail, and how to turn it off, before a
  server turns it on.
- The desktop app loads the site (ADR 0036), so it sends what the web sends. The phone app says nothing of its own yet
  and has no switch: what people do there reaches the collector through the workspaces' events, and they turn it off
  from the web; it can use the same route.
