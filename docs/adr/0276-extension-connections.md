# 0276. Extensions reach outside services through declared calls, made only by our server

- Status: Proposed (built: a key pasted once for the workspace, sent in a header, to a host the package names; see
  "What this version builds")
- Date: 2026-12-04
- Builds on: ADR 0275 (extensions), ADR 0144 (the Vault), ADR 0007 (sealed values), ADR 0015 (the Tool Gateway and
  approvals), ADR 0019 (every request's address checked as it connects, addendum of 2026-11-11), ADR 0053 (who is
  behind a run, outside text), ADR 0064 (the team's record of outside actions), ADR 0117 (an address carries data),
  ADR 0146 (the guarded fetch), [ADR 0210](0210-outbound-allow-lists.md) (the operator's lists, for addresses a
  workspace types)
- Amends: ADR 0275 (§2, §3, §7, §10), ADR 0144 (bindings, bound-only items, the Account kind, source values in memory
  for calls, managers seeing who connected their own account)
- Code: the declaration `packages/ato/src/connections.ts` (hosts, headers, paths, params, results, problems, and what
  this version builds: `SUPPORTED_CREDENTIALS`), `view.ts` and `runtime.ts` (call queries, `each`, `when`, the `call`
  action, `problem()` and `loading()`, the app's notice), `tools.ts` (`callToolSpecs`), `limits.ts`; engine
  `packages/engine/src/extensions/connections.ts` (one call, a screen's batch, a key's check), `credentials.ts` (keys
  as Vault items bound to a connection, the Outside services section), `credential-use.ts` (which item a call uses,
  its health and expiry, the hourly sweep), `identity.ts` (who is asking: the signed statement and its keys),
  `tools.ts` (agents' call tools); `net-guard.ts` (`publicOnly`); tables `vault_bindings`, `extension_connections`,
  `extension_identities`, `extension_subjects` (migration 0393); routes `apps/server/src/routes/app/extensions.ts`
  and `apps/server/src/routes/extension-identity.ts` (the public keys); client `packages/client/src/extensions/*`
  (the call batcher); web `components/extensions/ExtensionConnections.tsx`, `InstallExtension.tsx` and
  `capabilities.ts`; phone `apps/mobile/src/features/extensions/ExtensionsSettings.tsx`; author tool `scripts/ato.ts`;
  example `examples/extensions/github`; the authors' guide `docs/extensions.md` ("Outside services")

## Context

Extensions (ADR 0275) keep their own records and nothing else. Teams want screens and agents over the services they
already use, and companies that own a service want to bring it into the workspaces of their customers, with each
person's own permissions there. Letting a package reach the internet must keep what ADR 0275 promised: nothing a
package holds runs, secrets never reach a device, what it may do is shown before installing, and agents act through
the gateways that already check grants, approvals and outside text.

## Decision

1. **Declared calls, not requests.** A package declares in `connections.json` up to 4 outside services, one per host,
   and up to 20 calls each: the method, a path template, fixed query entries, typed params, whose credential it uses,
   and for a read how its JSON answer maps to a flat record or a list of them (paths and seven types, no
   expressions). A package never sends a free address, header or body, and never sees a raw answer. GET reads; every
   other method writes, and a write asks first unless its author says otherwise.
2. **Only our server calls.** Hosts are DNS names (never an address, a local name or a port), https only; every
   address a name resolves to is checked when the socket connects and the socket is pinned to it; a host the package
   names is public only, and a host the workspace types follows the operator's lists on a self-hosted server and is
   public only on the Cloud; an IPv4 address carried in IPv6 is judged as IPv4; redirects are answered, never
   followed; no cookies; a fixed set of headers. Time, size and rate are bounded, and a service's own "wait until" is
   honored.
3. **Credentials are Vault items.** A workspace's credential is a team item, a person's own a personal item, an OAuth
   grant or a credential of several parts an Account item. A connection binds an item: it goes only to the host it
   was bound for, as declared, and its seal names the binding; it is kept out of commands unless someone allows it; it
   is used only when the extension allows the call and the Vault allows the item for that person and that agent, at
   every call. A person's own credential serves only a call that person asked for and alone reads. An update that
   would send a credential elsewhere removes or unbinds it. Its health (refused, expiring) tells its owner once.
4. **No sign-in inside an extension.** Screens never ask for a secret; every credential is entered in the app's own
   screens.
5. **Screens** read a call like a table query and run one from a button; a failed call never blanks a screen, and the
   app names the problem in its own words unless the screen shows its own state for it.
6. **Agents** get one tool per call the package offers them, at their level on the extension. Answers are mapped
   records handed to the model as outside data. A write that asks first is an approval; any write is an outside action
   for routines and for the team's record; the address a call builds is checked as any address an agent opens.
7. **Who is asking.** To a service its author declares as their own, each call carries a short-lived signed statement
   (a JWS with EdDSA over Ed25519, audience-bound, 90 seconds, a unique id, bound to the method and address): the
   workspace and the person by pseudonyms per package (the person only when the call runs as them), the agent and
   what it acts for. Names and emails go only when declared and shown at install. The key is derived per workspace and
   package, never stored, published with the previous one for a week after a rotation.
8. **Linking, for a service's owner.** A workspace links to its account at the service with a key made there, and our
   server sends its issuer and public keys; a key links once, and a link to another workspace waits for the service's
   own admin. Each person links their user once on the service's page, confirmed server to server with a one-time code
   and a verifier. This works the same on every server, with nothing to register per server. OAuth 2 is supported for
   services with their own sign-in, best on the Cloud, where one redirect address serves every workspace.
9. **Shown and recorded.** The install review names each service, what will be asked for, what is read, changed and
   sent, who learns who is asking, and what agents may use; an update that widens any of it, or changes how a
   credential is sent, asks again. Every call is in the audit log, and its credential's use in the item's history,
   never a body or a secret.

## What this version builds

The format is complete, so a package written now doesn't change as more is built. Until a kind is built, `ato check`
refuses it with `ato.not_supported` (`SUPPORTED_CREDENTIALS`, widened one step at a time), so no package asks for what
the platform can't do yet.

- **Built.** Hosts the package names. A workspace key pasted once, of one part, sent in a header, with its check
  ("Connected as") and its expiry header; kept as a team item bound to the connection, added for the extension
  (bound-only) or picked from the Vault; refused, expiring and changed keys told to who manages credentials once.
  Call queries, `each`, `when`, `problem()`, `loading()`, the app's notices and the `call` action, on the web and the
  phone. Agents' call tools, with approvals, the run policy, the team's record and the address check. The signed
  statement to an author's own service, its public keys (`/api/extension-identity/<workspace>/jwks.json`), "Copy key
  info" and "Make a new key", and the service's own `agentes_error` codes. The review and an update's changes. Audit
  rows and the item's history. `bun run ato check` naming each service and counting the calls each view makes at most.
  The `github` example, end to end on recorded answers in its test.
- **Not yet.** A host the workspace sets or a sign-in names (`settings`). A credential of several parts, Basic, or a
  key in the address. Each person's own credential (a pasted key, OAuth, a link to the service's user, or a statement
  that names the person), so statements carry no `sub` yet and `share` has nothing to send. OAuth 2 and the Account
  kind. Linking a workspace to a service's account (`link`). The app's "Connect your account" button.

## Consequences

- Packages become useful over real services without running anything of theirs anywhere.
- A service's owner can apply each person's own permissions from a statement it verifies with a public key.
- One place for every secret agents and extensions use: the Vault's owners, audiences, agent lists and history apply.
- A workspace's credential acts for everyone in its audience; the review and the Outside services section say so.
- Mapped results trade completeness for safety: a field a package didn't map can't be shown or leak.
- Calls are as live as the service: nothing is cached, nothing polls, and a screen reads again when asked.
- Not in this design: caching, inbound events, pagination beyond a param, read-by-POST APIs, binary or nested bodies,
  calling a connector's tools, publisher verification by domain.
