# 0273. Requests read by what matters to decide, and nothing counts down on them

- Status: Accepted. Amended 2026-12-02: no card or list shows the values a request runs with (addendum)
- Date: 2026-12-01
- Code: client `lib/approval-words.ts` (`approvalTitle`, `approvalDoing`, GitHub titles), `lib/approval-review.ts`
  (`approvalPlace`, `whereOnCard`, `approvalDetail`, `approvalChange`, `approvalWarning`), `lib/approval-kind.ts`
  (`approvalTraits`), `lib/agent-computer.ts`;
  web `components/RequestCard.tsx` (`heading`, `notice`, "See all"), `ApprovalAsk.tsx`, `ApprovalRead.tsx`,
  `RightHandApprovalsCard.tsx`, `ChatCards.tsx` (`SecretCard`), `vault/VaultSave.tsx`, `ActionCard.tsx`,
  `browser/BrowserHandoffCard.tsx`, `pages/NotificationsPage.tsx`, `pages/ApprovalsPage.tsx`; phone
  `features/chat/asks.tsx` (`AskCard`), `chat/cards.tsx`, `chat/SecretCard.tsx`, `approvals/ApprovalSheet.tsx`,
  `approvals/RequestScreens.tsx` (routes `approval-details/[id]`, `approval-text/[id]`), `activity/ActivityScreen.tsx`,
  `shared/WaitingCard.tsx`, `ai/OfferApprovals.tsx`, `task-manager/TaskScreen.tsx`; tests
  `apps/web/test/approval-cards.test.tsx`, `vault.test.tsx`, `agent-proposal.test.tsx`, `apps/mobile/test/features/approval-review-phone.test.ts`,
  `approval-card-fold.test.ts`, `packages/client/test/approval-review.test.ts`

## Context

An approval card led with who asked and the kind of request, and the action came as the tool's words with its
repository ("Alterar PR em agentes-chat/agentes-chat"). What the agent would write, the one thing worth reading before
deciding, was behind "Ver …". A "Goes to production" chip could be wrong: any value that contained "prod", the PR's own
text included, set it. Every request (approvals, secrets, a proposed agent, help in the agent's browser) carried a
fuse burning down to its expiry and "23 h to decide", amber on the phone, on the card, its screen and the inbox's rows:
pressure where the person only needs to read and decide. The secret request's card said the value was encrypted, where
it would travel, and offered Personal/Team, the agents that may use it and the username, on a card whose agent is the
one that asked.

## Decision

1. **An approval reads in the order it is decided**: what it does with its object as the title ("Update the
   description of PR #128", "Comment on issue #45", "Merge PR #42"), where it acts (the service's mark and the place,
   "Open in GitHub" for a PR), the agent's why in three lines at most, the one warning that is true (it goes to
   production, it leaves the company or goes to someone else, it can't be undone or only with a revert, it stays in
   drafts), the text it will write when it writes one, then Approve and Refuse. "Refuse" replaces "Not now" on the web.
2. **Production comes from the action or an environment value**, never from words in a text the request carries.
3. **The rest is a step away**: on the web "See all" opens the values in the card and the inbox reads the request on
   its own layout (`ApprovalRead`); on the phone "See the whole request" pushes the request's screen, and from it
   "Request details" (the values, the exact call, where it came from, who decides, until when) and the whole text are
   screens of their own.
4. **Decided, a card shrinks** to its title and who decided, and when.
5. **Nothing counts down on any request**: no fuse, no time left, no urgent color, on a card, a request's screen, the
   inbox, Home or Activity rows, the agent's computer banner or status. A row says when the request came; a request's
   details say until when it is valid ("Valid until 13:41"); one that ran out still reads as expired. The server's
   expiry doesn't change.
6. **A secret request's card says only what the person needs**: what is asked as the title, where only when it is a
   place the person knows (a site), the field, and one line "Save to the Vault for <agent>", checked by default: the
   agent that asked is the one that will use it. It is kept as the person's own, for that agent, with the username the
   agent gave; sharing it with the team or with other agents, or fixing the username, is done on the Vault. No note on
   encryption or on where the value travels.
7. **Activity and inbox rows say what the agent wants to do**: the agent's name, then "Wants to update …".

## Consequences

- A request is decided from its card without opening anything in the common case, and the card is shorter than before
  for every kind.
- A team copy of a secret can no longer be chosen on its card; it is one step on the Vault afterwards.
- The countdown's pieces are gone (`ExpiryFuse` in the design system, `ExpiryLine` and the time-left helpers); a later
  need for urgency has to come from the request itself, not from its clock.

## Addendum (2026-12-02): no card or list shows the values a request runs with

Where a request is listed with others (a card of several requests, the right hand's digest, a task's screen on the
phone), the line under its title says where it acts by the card's own rule (`whereOnCard`): a connector's place in
words that the title doesn't already say ("acme/loja"), else its service's name; an email, to whom and its subject.
One helper writes that line for the web and the phone (`approvalDetail`). It never lists the values the request runs
with, neither labeled ("Owner: acme · Repo: loja · Pull number: 131") nor as a call kept after its connection went
wrote them (`owner=acme`): only a request's details show them, whole. Two requests for one tool with different values
read alike on a card of several until one is opened; its details, a tap away, tell them apart.
