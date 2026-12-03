# 0274. Product analytics behind one adapter, on by default, with the person's switch

- Status: Accepted
- Date: 2026-12-03
- Code: providers' list `packages/tokens/src/analytics.ts` (`ANALYTICS_PROVIDERS`); config `packages/config/src/schema.ts`
  (`ANALYTICS_PROVIDER`, `ANALYTICS_API_KEY`, `ANALYTICS_API_URL`, `ANALYTICS_SECRET_KEY`), `index.ts`
  (`productAnalyticsOf`); browser controller `packages/client/src/lib/analytics.ts` (`createAnalytics`,
  `AnalyticsAdapter`, `AnalyticsEvent`, `AnalyticsPage`); web adapters `apps/web/src/lib/analytics/*` (`ADAPTERS`,
  `himetrica.ts`, `http.ts`, `useAnalytics`, `useAnalyticsSwitch`), the note `pages/onboarding/UsageNote.tsx`, the
  switch in `components/AccountSettings.tsx`; server events `packages/engine/src/product-events.ts` (`productEvent`,
  `firstIn`, `sendProductEvent`, job `product_analytics.track`), senders `packages/adapters/src/product-analytics.ts`
  (`SENDERS`); routes `apps/server/src/routes/app/account.ts` (`auth-config`'s `productAnalytics`, `me`'s
  `productAnalytics`, `PUT /me/product-analytics`); column `users.product_analytics` (migration 0390); tests
  `packages/client/test/analytics-lib.test.ts`, `packages/adapters/test/product-analytics.test.ts`,
  `packages/engine/test/product-events.test.ts`, `apps/server/test/product-analytics.test.ts`,
  `packages/config/src/index.test.ts`

## Context

Whoever runs a server (the Cloud first) had no way to see where new people stop in the onboarding or which first steps
(an app connected, a skill added, an AI account, a computer, a teammate) come before a workspace keeps going. The
installation's usage report (ADR 0060 §5, `TELEMETRY`) answers another question, how many installations run and how
big they are, and must stay what it is: counts per installation, nothing about a person. Product analytics is about
people, so it needs its own switch, its own consent and nothing in common with that report.

The analytics provider is a choice of whoever runs the server, and a self-host must be able to send to its own
collector or to none. A payments integration on the provider's side finds the person by the address they pay with, so
the person has to be known there by their e-mail too.

## Decision

1. **One list of providers, one adapter each.** `ANALYTICS_PROVIDERS` (in `@agenteschat/tokens`, read by the config,
   the server and the apps) says what each provider needs (a public key, an address) and its own address. Each provider
   is one adapter in the browser (`ADAPTERS`, loaded only when the server names it) and one sender on the server
   (`SENDERS`, null for a provider with no server API); both are typed `Record<AnalyticsProviderId, …>`, so a provider
   added to the list without its adapters fails the type check. Today: `himetrica` and `http` (each event posted as JSON
   in the Segment spec's shape to `ANALYTICS_API_URL`). The screens and the engine speak only to `AnalyticsAdapter` and
   `productEvent`; no provider's name appears outside its adapters and its line in the list.
2. **Off unless the operator names a provider.** `ANALYTICS_PROVIDER` unset: nothing is sent and no analytics code
   loads. With one: the browsers get the provider, its public key and address from `auth-config` (never the secret
   key); with `ANALYTICS_SECRET_KEY` too, the server sends its own events. Independent of `TELEMETRY`: either can be on
   without the other.
3. **On by default for each person, said once, turned off in two places.** `users.product_analytics` is true for every
   account. The onboarding's first step (the workspace's and the member's) says it in one line, with Turn off; Settings
   › Your account keeps the switch. Nowhere else: not on the sign-in or sign-up pages, not on every step. The switch
   belongs to the account and holds on every device. Turned off, the browser forgets the person and stops the adapter
   at once (before the server answers), and the server's job drops what was already queued for them.
4. **What goes is small on purpose.** The browser identifies the person by their account id, with their e-mail (so the
   provider's payments integration can match them) and the app's language; never their name. Pages are the
   onboarding's steps; events are a closed list (`AnalyticsEvent`, `ProductEvent`) with properties that are ids, counts
   and choices, never text anyone typed. The server's events carry the account id only. Nothing leaves before sign-in.
5. **The browser waits, then sends or drops.** `createAnalytics` holds calls (up to 50) until both the server's config
   and the person are known, then loads the adapter and sends them after the identify; with either missing they are
   dropped. A load that lands after its config or person changed is stopped. Another account on the same device is
   reset first. An adapter's failure never reaches the app.
6. **Server events go through the outbox, never in a request.** `productEvent` queues `product_analytics.track` after
   the thing it describes (a failure to queue is swallowed); with no sender at boot nothing is queued
   (`enableProductEvents`). `once` keys an event (a member joining a workspace counts once); `first` adds a workspace's
   first of its kind (`first_connector_connected`, `first_skill_added`, …), queued once per workspace through the
   outbox's dedupe key and read after the thing was made, removed ones counted. The job checks the person's switch when
   it sends; a provider's refusal for good (4xx other than 429) is dropped, anything else retried.

## Consequences

- Adding a provider is one line in the list, one browser adapter and one sender (or null), with no change to screens or
  engine code.
- A self-host that sets nothing sends nothing; the Cloud sets the provider through env vars like any other install
  (ADR 0002).
- The privacy policy has to say that the app records use with the account's e-mail, and how to turn it off, before a
  server turns it on.
- The desktop app loads the site (ADR 0036), so it sends what the web sends. The phone app sends no events of its own
  yet and has no switch: what people do there reaches the provider through the server's events, and they turn it off
  from the web.
