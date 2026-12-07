# 0277. The location request: a person shares where they are, once

- Status: Proposed
- Date: 2026-12-06
- Code: `packages/engine/src/location-request.ts` (`ask_location`, `shareLocation`), `questions.ts` (the kind, what
  the card and the agent read), `run-tools.ts` (`postPauseCards`), `packages/db/migrations/0402_ask_location.sql`,
  `apps/server/src/routes/app/questions.ts` (`POST …/questions/{id}/location`), the cards on the web
  (`apps/web/src/components/RequestCard.tsx`) and the phone (`apps/mobile/src/features/chat/asks.tsx`, `expo-location`)

## Context

People ask agents for things that depend on where they are: "a good restaurant open near here?", "a pharmacy on my
way?". An agent knows the person's time zone and nothing else about their place. It can search the web and use its
browser, so finding places is already in reach; what it lacks is the point to search around.

## Decision

1. **One tool, `ask_location`.** The agent asks the person behind its run to share their location, once, with a
   short message in its own words ("Can you share your location? Then I'll find restaurants open near you."). No
   places or maps service of ours: with the point, the agent searches the web or uses its browser.
2. **A question of its own kind.** The request is an `agent_questions` row with `kind = 'location'`, so it waits,
   expires (24 hours), is withdrawn, notified and released exactly as `ask_user` is. Its card offers Share and
   Decline; a reply in words still answers it, and the agent reads it as words.
3. **Only the asker shares.** The request is for the person behind the run (`runAuthority`), never for the room,
   even in a channel. A routine's background run can't ask: nobody is there.
4. **The point is the agent's, the place the card's.** The device sends latitude, longitude, accuracy, whether the
   person allowed only an approximate location, and the place its own geocoder named (the phone; the web names
   none). The agent reads all of it in the tool's result, for that request (it is told not to keep it in memory).
   The card never carries the point: `answer` is withheld from the card, and `shared_location` keeps the place only
   in a DM the person alone reads; elsewhere the card only says it was shared.
5. **The device asks the system first.** On the phone, the system's when-in-use permission, once, with our purpose
   string; Precise off gives an approximate point; denied sends the person to Settings. On the web, the browser's
   own geolocation prompt. No background location, ever.

## Consequences

- One new migration (two columns on `agent_questions`); everything else rides on questions.
- The request cards (approval, secret, question, help in the browser, location) share one look from here on: the
  agent's sky, its face and what it asks on the first line, its words at the size of a message, what it asks for
  under them, then the decision. The decision's main action is a capsule in the agent's deep tone and the others are
  their words alone: the kit's `Button` (`tint`, the `quiet` variant), which the card's footer gives every button in
  it through `ButtonTint`, so no app sheet restyles the kit's buttons. A choice card (ADR 0124) is drawn as a
  question.
