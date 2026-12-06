# 0275. Extensions: `.agentes` packages of screens, data and agent tools, written in Ato

- Status: Proposed
- Date: 2026-12-04
- Amended 2026-12-04: §2, §3, §7 and §10, outside services a package reaches through calls our server makes
  ([ADR 0276](0276-extension-connections.md))
- Builds on: ADR 0010 (live updates), ADR 0015 (the Tool Gateway and approvals), ADR 0016 (connecting apps is
  `manage_connectors`'), ADR 0039 (an agent's grants on one connection), ADR 0053 (who is behind a run, the run policy
  and outside text), ADR 0064 (the team's record of outside actions), ADR 0173 (an agent's approvals level), ADR 0252
  (runs an integration app's message starts)
- Code: language `packages/ato` (`bundle.ts` the package and what it may do, `manifest.ts`, `schema.ts` tables and
  record checks, `content.ts` the records a package comes with, `view.ts` views and actions, `catalog.ts` components and
  icons, `expr.ts` and `functions.ts` formulas, `resolve.ts` and `nodes.ts` what the apps draw, `runtime.ts` a screen's
  state, queries and actions, `tools.ts` agents' tools, `video.ts` videos' addresses and the players' messages,
  `returns.ts` an answer's shape and its check, `limits.ts`, `version.ts`); engine `packages/engine/src/extensions/*`
  (`package.ts` a file or an address, `install.ts`, `records.ts`, `content.ts` the package's records read in memory,
  `access.ts`, `tools.ts`, `store.ts`, `events.ts`; agents working in place: `agent-runs.ts`, `agent-run-ledger.ts`,
  `agent-runs-context.ts`, `answer-tool.ts`, `screen-run.ts`, `person-access.ts`); tables
  `packages/db/src/schema/extensions.ts` (migrations 0392, 0394 and 0395); routes
  `apps/server/src/routes/app/extensions.ts`; the video player page `apps/server/src/video-page.ts` (`/embed/video`);
  client `packages/client/src/extensions/*`
  (`agent-run.ts` and `agent-run-words.ts` for §13); web `components/extensions/*` (videos in `AtoVideo.tsx`, §13's
  dialog in `AgentRunDialog.tsx`), `pages/ExtensionPage.tsx`, routes `org.$orgId.extensions.*`,
  `pages/agent/ExtensionAccess.tsx`; phone `apps/mobile/src/features/extensions/*` (videos in `AtoVideo.tsx`, §13's
  sheet in `AgentRunSheet.tsx` and `agent-run-store.ts`, route `app/(app)/extension-agent/[run].tsx`); author tools
  `scripts/ato.ts` (`bun run ato`); examples `examples/extensions/crm`, `examples/extensions/support`,
  `examples/extensions/hiring`, `examples/extensions/courses`, `examples/extensions/expenses`,
  `examples/extensions/projects` and `examples/extensions/knowledge`; the authors' guide `docs/extensions.md`;
  outside services `connections.json`, ADR 0276

## Context

People want to add whole screens to a workspace, made by someone else: a CRM, a support desk, a pipeline of their
own, with agents working in them as people do. Whatever does it has to run where our rules hold: no third-party code
in the server process (it holds every workspace's keys), no keys in a client, Postgres as the only dependency of a
self-host, and every model and tool call through our gateways. It is installed by people who don't read code, so what
it may do has to be shown in plain words before it is installed, and it can't do more than it showed.

Three ways were weighed:

- **A page of the publisher's in a frame.** Any interface, but it looks foreign (its own fonts and colors, dark mode
  or none), doesn't follow the person's language or the phone, needs the publisher's server running, keeps the data
  there, and agents reach it only through an API of its own. A framed page can also ask for a password it shouldn't.
- **The publisher's code in a sandbox, drawing our components** through messages. Flexible, but every surface (web,
  desktop, phone) needs a hardened runtime for downloaded code, phone app stores don't let an app run code it
  downloads after review, and what a package does can only be learned by running it.
- **A document of our components**, with formulas, data and actions the platform defines. The interface is only what
  our components can do, but nothing in the package runs, every surface draws it with its own parts, and what it may
  do can be read from it before it is installed.

Platforms that let others add to their screens settle on the last two. We take the third, which needs neither a
runtime for others' code nor the publisher's server.

## Decision

1. **An extension is content, never code.** A `.agentes` file is a zip of JSON and text: screens written in Ato (a
   tree of our components per view), the tables they keep, its texts in each language and a guide for agents. The
   server reads it, the apps draw it with the design system's own parts, and its formulas run in our own evaluator.
   Nothing a package holds is ever run: not on the server, not on a person's device, not on a workspace computer (code
   on a workspace computer is a later decision, §10).

2. **The package.** Its layout is fixed: `extension.json` (required: an id like `acme.crm`, a semantic version, the
   name, the publisher, the default language, the pages and the sensitive operations), `data/schema.json`,
   `connections.json` (outside services, ADR 0276), `views/<name>.json`, `locales/<tag>.json`, `agents.md`, `README.md`, `README.<tag>.md` (the README in one of the
   package's languages, else `ato.unknown_locale`), `LICENSE` and `signature.json`. Any other file
   is refused (`ato.unknown_file`), not ignored, so a package carries nothing we don't read; what an operating system
   adds to an archive (`__MACOSX/`, `.DS_Store`, `._*`) is dropped, and one folder around everything is taken off.
   The archive is read within its limits before anything is inflated (its size, the number of files, no links, the
   sum of the sizes it declares, each entry inflating to exactly its declared size), each JSON file within its own
   (size, nesting before parsing, values after), and every problem comes back at once, each with its file and JSON
   path. The manifest and each view name the version of the language they were written for, a date
   (`"ato": "2026-12"`): the apps read every version they list, and a version is retired only with a year's notice.
   A publisher may sign: `signature.json` holds an ed25519 public key and its signature over the line
   `agentes-extension-signature-v1` and every other file's SHA-256 and path, one per line, sorted by path. An install
   shows the key's fingerprint (the first 128 bits of its SHA-256, in groups of four); the first signed install keeps
   the key, and an update signed by another key, or not signed, is refused (`extension.key_changed`). Authors check,
   sign and pack with `bun run ato` (`check`, `keygen`, `sign`, `pack`), which runs the server's own check
   (`checkPackage`), so what passes there installs, and packs the same files to the same bytes. The media type is
   `application/vnd.agentes.extension+zip`.

3. **Installing asks once, for what it can do.** Who connects apps installs (`manage_connectors`, ADR 0016), from a
   file or from a public https address the server fetches (no redirects, no private addresses, no credentials in it,
   5 MB and 20 s at most). It takes two steps, both stateless on the server: the preview reads the package and says
   what it is (name, publisher, version, license, the key's fingerprint, its README in the person's language through
   the package's languages, else `README.md`: `readmeFor`) and what it may do; the install
   receives the same package again with the SHA-256 the person saw and the changes they agreed to, and is refused if
   either moved (`extension.package_changed`, `extension.consent_needed`). What it may do is never declared: it is
   computed from its content (`capabilitiesOf`): its tables and what agents may do in each, what people may write from
   its screens (`deals.update`, with the fields its actions set), its pages, whether it opens web addresses, plays
   video files or a video site's player, writes to agents or asks them to work in place (§13), its sensitive operations,
   and the outside services it reaches, what it asks for, what it reads and changes there, who learns who is asking, and
   what agents may use (ADR 0276). An update is the same id at a newer version; it keeps the install's data, whether it
   is on and the agents' access, and asks only for what is new (`capabilityChanges`: a table, agents reading, writing or
   deleting in one, a write from a screen, links, writing to agents, asking them to work in place, playing video files,
   a video site's player, an operation no longer sensitive, a new service, a new change there, a service told who is
   asking, a call agents may now use, or a credential sent differently). Turned off, an extension
   has no pages and no tools and keeps its data; removed, its records and the agents' grants go with it. A workspace
   has at most 50, one per package id. Installing, updating, turning off or on and removing go in the audit log with
   the version and the SHA-256.

4. **Screens.** A view (`views/<name>.json`) declares its title, how it opens (`page`, `sheet` or `dialog`), its
   params (up to 10 names), its own state, its data (live queries of its tables) and a tree of components. There are
   30: layout (Page, Section, Stack, Columns, Split, Divider, Tabs), content (Text, Field, Status, Person, Notice,
   Empty, Stats, Chart, Detail), media (Video, Embed), collections (List, Table, Kanban, Thread) and inputs (Button,
   Menu, SearchField, Segmented, Select, Toggle, Form, Composer). Each takes only its listed props. Color comes only as
   a tone (neutral, info, success, warning, danger), drawn as text color, never a filled label; icons are named from a
   list of 46 that each app draws as its own; there is no markup, style, image or font (videos are §11's). The
   manifest's pages (up to 12, views without params) are the extension's entries in the sidebar. Events (`press`,
   `submit`, `change`, `move`, a video's `progress` and `end`) run up to 20 actions: `set` state, `open` a view (as a
   page, sheet or dialog), `close`, `toast`, `data.insert`, `data.update`, `data.delete`, `ask` (an agent),
   `agent.run` (an agent working in place, §13), `link`, `copy`, `refresh` and `if`/`then`/`else`; a Composer may
   hold a key of the view's state (`bind`), so an action can put a draft in it. Any action may carry `confirm`, a
   question asked before it runs, and with
   it `confirmText` (what happens), `confirmLabel` (the button's verb) and `confirmTone` (`danger` or `neutral`; a
   delete is `danger` unless it says otherwise), refused without it (`ato.bad_action`); a delete, or an operation the
   extension marked sensitive, asks in our words when it carries none, naming the record by its table's `title` field
   when the screen has it. While a question is open the control that asked takes no second press but shows no work. A
   form's submit may be `danger` (`submitTone`); a thread's message may carry a `tag` after its author's name, whose
   face is always the author's own, never drawn from the view's `name`. A view opens with plain values (text, a
   number, true or false, null): a page keeps them in its address, which a link copies and history keeps, so they name
   a record (its id), never carry one. A list or a record written as a param is refused at install, and one a formula
   gives opens as null. Every component, prop, field, state key, view, param, text key and formula is checked when the
   package is read.

5. **Formulas.** A text that starts with `=` is a formula (`'=` starts a literal one): names (`state`, `data`,
   `params`, `user`, and where an event or a collection gives them, `item`, `index`, `form`, `value`, `to`, `column`,
   `result` and, in an `agent.run`'s `apply`, `answer`), members, arithmetic, comparisons, `&&`, `||`, `??`, `!`,
   `? :`, lists and objects, and 48 functions
   (lists, text, numbers, formatting in the person's language and time zone, dates, a choice's label and tone, a
   person's name, the package's texts). List functions take `it` (`filter(data.deals, it.value > 1000)`) or a quoted
   field (`sum(data.deals, 'value')`). Our own parser and evaluator run them: nothing reaches JavaScript (no `eval`, no
   `Function`, no prototype, no host object; `__proto__`, `prototype` and `constructor` can't be named), each
   evaluation has a budget (2,000 characters written, depth 48, 50,000 steps, 20,000 characters of text), and a
   failure is an empty value, never a crash.

6. **Data.** `data/schema.json` declares up to 20 tables of up to 60 fields each, typed (text, number, money,
   boolean, date, datetime, choice, person, agent, email, url, phone), with required, default, bounds, currency,
   options and their tones, the field that names a record, and what agents may do in the table. Money is a number; a
   money field that names no currency is in the workspace's, the currency of the country its time zone is in
   (America/Sao_Paulo → BRL; a zone of no country, USD; `workspaceCurrency`), for every member and in the agents'
   tools alike: never a person's language, or the same amount would read in two currencies. The platform keeps the
   records, per workspace (`extension_records`, with `org_id`), each one JSON checked against its table on every write
   (`checkRecord`), with the fields every record has (`id`, `createdAt`, `updatedAt`, `createdBy`, `updatedBy`)
   written only by the platform. People write only what the extension's screens write: the operations found in its
   actions, with the fields they set (`Bundle.ops`); anything else is refused (`extension.op_not_allowed`), so the
   API can't do more with an extension's data than its screens can. A sensitive operation needs the person's
   confirmation (`confirmed`, else `extension.confirm_needed`). Reading needs membership; writing needs being able to
   post. A query takes one record by id, or a list with conditions (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`,
   `contains`, `empty`; a condition whose value comes out empty is left out), a search over the record's text, an
   order and a limit, or a count or a sum; a screen's queries go in one request (up to 12). A record holds up to
   32 KB, a table up to 50,000 records, a query returns up to 500, and a person or an agent writes up to 120 a minute
   in a workspace. An update that drops a table or a field keeps the data: a record reads with the fields its table
   declares now. The records a package comes with are §12's.

7. **Agents.** Each table gives tools written by us, never by the package: `<prefix>_<table>_find`, `_create`,
   `_update` and `_delete` (the prefix is the id's last word, unique in the workspace and kept as other extensions come
   and go), with inputs from the fields and descriptions in which the package's labels are cleaned and quoted, so a
   label can't pass for an instruction; and one per call of its outside services, under the same grants (ADR 0276). An agent has them only by a grant on that install, set by who manages the
   agent: none, read, or read and write (`extension:read`, `extension:write`, as a database's, ADR 0039). "All tools"
   never covers an extension, and a table's `agents` caps what any agent may do in it (reading and writing by default,
   deleting only when it says so). An agent's write goes through the same record check as a person's. The records
   are the workspace's own, so to the run policy (ADR 0053) a find is a read and a write is an internal change, as
   an issue's: a person's run and a routine's write them, an agent that always asks asks first (ADR 0173), and a run
   an integration app's message started asks a person (ADR 0252); no write is an action outside the workspace for
   the team's record (ADR 0064). A sensitive operation always waits for a person's approval, with the agent's why
   (ADR 0015). Answers are framed as outside data, since records hold whatever people, customers and agents wrote (up
   to 50 records, 4,000 characters each and 40,000 an answer), and `agents.md` reaches the run as a connected server's
   instructions do: its first 4,000 characters, inside the same frame.

   An agent without a grant still knows what it could be given: its prompt names the workspace's extensions that are
   on and that it can't use (up to six, then how many more, each name cleaned of quotes, brackets and invisible
   characters and quoted, with up to four tables agents may use), so asked about one it answers in a line that it is
   installed here but not given to it, and that someone who manages it gives it on its page, and never looks for it
   in other apps, connectors or code. It asks with `request_permission` (`extension:<install>:read` or `:write`, only
   above what it holds and up to what the package lets agents do). Who manages the agent decides, as for any access
   request (ADR 0015), and nothing changes before that. The card says it is an extension and quotes its name, so a
   package named like a connector never reads as that connector, and its write level says deleting too where a table
   lets agents delete. Approving sets the level through the same call as the agent's page (Tools and access ›
   Extensions) and the extension's agents, which refuses a level the package doesn't offer, so a package capped, or an
   install turned off or removed, while the card waited turns nothing on, and the agent is told so. For tools on
   demand (ADR 0043) each extension is a group of its own, named with the agent's level; `find_tools` names the
   permission an extension's next level needs, and the extensions the agent has nothing of whose name or tables a
   search names; a grant made mid-run reaches the run, a computer brain's included.

8. **In the apps.** An extension's pages are under its name in the sidebar (`/org/<org>/extensions/<install>/<view>`,
   the params in `?p=` as JSON, read back only as plain values under names the view declares); sheets and dialogs open
   over the page, up to six deep. Its texts follow the person's language through the package's languages, then its
   default one. Queries are live: when a table's records change, the screens that read it read again
   (`extension.records`, at most every 200 ms). A link shows its whole address before it opens in a new tab; `ask`
   puts the text in the agent's message field for the person to send, never sending it by itself (`agent.run` opens
   the platform's dialog instead, §13). With no agent
   named it goes to one that can read the extension (`askTarget`: the conversation's agent, the right hand, then the
   first by name), and to an agent that can't, only after the person hears so and chooses to give it access (who may
   grant) or to ask anyway. A confirmation shows the package's question, sentence and button words, or ours, with the
   item lowercased in the sentence and the record's name under it (`confirmWords`). A chart with no items, or only
   zeros, says in our words that there is nothing to show yet, where it would be drawn (`chartIsEmpty`), on the web and
   the phone. An `Empty` takes its look from where it sits (`pageEmptyKey`): a page's only part is the page's empty
   state; anywhere else it is the app's empty line on its container's edge, its button a text button, so no author has
   to choose; neither draws the package's icon. Money in a chart keeps its currency's cents whenever a value has any
   (`currencyDigits`). An agent's write level says it deletes where a table lets agents delete (`agentDeletes`). Settings ›
   Extensions lists the installs, installs from a file or an address with the review of §3, updates, turns off and on,
   removes and picks the agents; an agent's page sets its level in each extension.

   The phone draws the same views with its own parts, as its own screens are: an extension's pages are a group of
   rows in You, one group per extension; a page is a pushed screen with its buttons in the bar (the main one as its
   icon, the rest in one "…" menu), a sheet a screen pushed over it, a dialog the system's sheet (and anything opened
   over a dialog a sheet over that one). The system's back, the edge swipe and pulling a sheet down close the frame,
   as "close" does. A table becomes list rows (its first column the title, a status or an amount at the end), a board's
   card moves with a long press, a date is picked in two steps (its month, then its day), and a pull refreshes. A
   confirmation, and the question before words go to an agent that can't read the extension, are the system's
   alerts; a thread's tag follows the author's name on its line, muted, as on the web. A `Video` plays in the system's
   player and an `Embed` in the server's `/embed/video` page in a web view, both 16:9 at the screen's width. An
   extension's pages open from the website's links too (`/org/<org>/extensions/<install>[/<view>]`, ADR 0035).
   Settings › Extensions on the phone lists the installs, turns them off and on, removes them and picks the agents, and
   an agent's page sets its level beside its apps; installing and updating open the website's Settings › Extensions in
   the app's browser, where the review of §3 has room for the tables, the capabilities and the key.

9. **Limits and live updates.** Every bound is in one place (`LIMITS`, §13's answers and runs among them), checked
   when a package is read, on every
   write and while the apps draw; past one, the package or the write is refused with the limit named, never cut
   short. Changes go out to the workspace with ids only (`extension.changed` for an install, `extension.records` for a
   table's records), and the apps read again through the API with the reader's own permissions (ADR 0010).

10. **Not in this version**: code from the package on the workspace computer, a widget for a site's visitors, agents
    writing extensions, a catalog of extensions and updates that install themselves, an extension's own sign-in
    screens (never: ADR 0276 §4), files in records, and fields that point at another table's records.
    Each is its own decision.

11. **Videos.** `Video` plays a file from an https address (`.mp4`, `.webm`, `.mov`, `.m4v`, `.ogg`, `.ogv`) in the
    app's own player (the system's on the phone); `Embed` plays a YouTube, Vimeo or Loom video from its address as
    copied from the browser, which `video.ts` reads into the site and the video's id (and Vimeo's unlisted hash).
    Both are a cover the app draws (the title, where it plays from, where it starts) until the person presses play:
    nothing is fetched before. A file's address is on its cover whole, since a formula may have put data in it, and
    it must name a public host (an IP address or `localhost` is refused): pressing play has the person's device fetch
    it, and a package's video shouldn't reach into the network that device is on. A site's player address is ours,
    built only from those parts (YouTube's without cookies, Vimeo's with do-not-track). A source written in the
    package, a literal or a text of its languages (checked in each), that isn't one of these is refused when it is read
    (`ato.bad_video`); one from a record draws a notice of what plays there (both kinds, for an address that is neither
    a video file's nor on one of the three sites: `videoNote`) and offers to open the address, shown first.

    A site's player plays inside `/embed/video`, a page of the server's own with its own policy (its script and style
    by hash, frames only from the three players' paths, framed only by the app), framed by the web app and loaded by
    address by the phone in a web view, so the players get a real referrer and the page's own policy. The app's
    policy never lists a video site, and ADR 0019's frames don't change. Framing the players in the app itself would
    have meant adding their paths to the app's `frame-src`, which is what stops a frame of an agent's page from
    navigating itself away (ADR 0019): widened, it would let such a frame navigate itself to a player's address with
    data in the query string, a way out that can't be proven closed (a video's owner sees the pages it is embedded in,
    and a source's path stops counting after a redirect). An agent's frame that navigates itself to `/embed/video`
    gets nothing: the page starts only when the app that framed it says so, the app listens only to its own frame,
    and agent pages can't frame it. The players run sandboxed there (no way to navigate the app), and the page only
    relays: what the player sends from its exact frame and origin goes to the app (on the phone with a secret of each
    load, since any frame reaches the app's bridge there), and the app's own code turns it into where the video is.

    `progress` saves where the person is (every 10 seconds of playing, on a pause, at the end, on leaving and when the
    app goes out of sight or away: the web page hidden or unloading, the phone app leaving the foreground; each only
    when it moved) and `end` runs once at the end, again after a replay; both read `position`, `duration` and `percent`
    (0–100). `progress` may only insert and update records (no `confirm`, no sensitive operation: nobody pressed
    anything, so nothing may stop to ask); a video's runs happen one at a time, each after reading the view's queries
    again, with the state its screen had when the video last reported, and the last one runs after the screen closes,
    with its data actions only. The save as the app goes away can't wait for a read: it takes the queries as its screen
    shows them, unless a read is still due after a write (the next save must find the record the last one made), so its
    write leaves before the page can go, and a save of that video still reading stops waiting and carries the newer
    place. A video's writes outlive the page that sent them (`keepalive` on the web). Installing shows whether an
    extension plays files or a site's videos (`videos`, `embeds`), and an update that adds one asks again. Loom's player
    says nothing back: its videos play without `progress`, `end` or a start, and since one can't be paused, another
    video starting puts it back to its cover.

    A cover may show a picture, which the server fetches in the person's place: `GET …/extensions/:id/cover?source=`
    (for every member who can open the extension, and only for a package that plays that kind of video). For a site's
    video the server builds the thumbnail's address from the video's id alone (YouTube's `i.ytimg.com` larger, then
    medium, picture; Vimeo's and Loom's oEmbed answers, whose `thumbnail_url` is taken only on the site's own image
    host), never from the address the package wrote; a `Video` names its own with `poster` (a `.jpg`, `.png` or `.webp`
    at an https address on a named host, checked as a source is). Nothing of the person goes with it: no cookie, no
    address or referrer of theirs, only the server's own name as the user agent. The fetch is the guarded one (public
    addresses only, the socket pinned to the one checked, no redirect, 5 seconds, 4 MB, a JPEG, PNG or WebP), and the
    picture is made small again as WebP (`thumbnail`, 480 or 960 wide), so a site's bytes never reach the app as they
    came. The app shows the picture under the cover's words with a scrim once it has loaded, in the same box, so
    nothing moves; a 404 (no picture, a refusal, a failure, remembered for a while) keeps the plain cover, which is the
    designed one. The browser keeps a picture a day (`private`), each person may ask for so many a minute, and the
    phone asks with its session like every picture of ours.

12. **Content that comes with the package.** A table may say `"content": true`: its records come in the package, in
    `data/content/<table>.json`, a list of objects each with an `id` (lowercase letters, digits and dashes, up to 64,
    unique in its table: its key) and the table's fields, each checked as a write is (`checkRecord`). A text field's
    value may be a text of the package's languages (`{ "t": key }`, alone), checked as every other text key is, and
    the record as each of the package's languages reads it must pass the check too, so a catalog, an FAQ, a price list
    or a training library reads in each person's language. A content table without its file, a file for a table that
    isn't content or doesn't exist, and a bad or repeated id are refused when the package is read, each at its place.
    A table brings up to 500 records in a file of up to 2 MB, a record holds up to 32 KB as any other (§6), and the
    files count toward the package's size (§2).

    Nobody writes it. A view's `data.*` action on a content table is refused when the package is read
    (`ato.content_read_only`), so `Bundle.ops` never holds one and the API refuses any write to it
    (`extension.op_not_allowed`); nor can it be a sensitive operation. Its `agents` may only grant reading, and an
    agent gets only its find tool, whose description says the records came with the extension and can't be changed.

    It is read from the installed package, never copied into `extension_records`. A query of a content table (one by
    id, a list with its conditions, search, order and limit, a count, a sum) runs the plan a table's SQL runs
    (`planConditions`, `orderPlan`), in memory, with the same answers and the same refusals, which a test holds by
    running the same queries on the same records through both. A record's `id` is its key, its `createdAt` and
    `updatedAt` the install's, and its `createdBy` and `updatedBy` the package (`package:<id>`), which no app draws as
    a person (`personOf`). Its texts come in the reader's language through the package's languages, an agent's in the
    package's default one, as the extension's other texts for agents; a search finds a record by its words in any of
    them. Left unordered it reads in its file's order. Another table points at a content record by its key in a text
    field (a lesson's progress keeps the lesson's key), and every place that takes a record's id takes a key for a
    content table and still requires a real id elsewhere; a field typed as a reference to another table is still §10's.
    It changes only with the install: an update brings its records, and every screen reads them again
    (`extension.changed`).

    The review says what comes with the package, counted with each table's names ("Comes with 3 courses and 9
    lessons": its `item` for one, its `label` for more), apart from the records the workspace keeps. To
    `capabilitiesOf` a content table is a table that agents may read and nobody writes: an update that adds, changes
    or removes its records asks nothing new, a new content table asks as a new table does, and a table that becomes
    content asks nothing (agents can do less), its stored records kept, unread while it stays content.

13. **Agents working in place.** A screen can ask an agent for something and get the answer back on the same screen,
    without the person leaving it: the action `agent.run`, with the request (a text of the package's languages),
    `agent` (an id or a handle; without one, the agent `ask` would pick, §8), `table` and `id` (the record it works
    on), `returns`, `apply` and `applyLabel`. It starts only on a person's press or send (`press`, `submit`), never on
    a video's events, a selection or a card's move, so no model is called without a click.

    The answer's shape is `returns`: free text (`"text"`, up to 8,000 characters), one value typed like a table's field
    (`"tickets.priority"`), or up to 8 named values, each a table's field or a text of its own (`{ "type": "text",
    "label", "max", "multiline" }`, its label fixed or a text of the package's languages, never a formula). A field
    brings its type, label, bounds and options; nothing in an answer is required and no default is filled in. The
    agent answers through one tool, `answer_screen`, whose schema comes from `returns` (`answerSchema`), with a line on
    why, or a few words on what stopped it when it can't. The answer is taken as the person will see it (trimmed,
    without hidden characters) and checked as a record write is (`checkAnswer`); a bad answer goes back to the agent
    once, and a second ends the run (`bad_answer`). Where the shape is text, a reply written instead of the tool is the
    answer once checked. Named values keep the order the screen writes them in, wherever they show (the dialog, the
    sheet, the tool's schema, the agent's list of what to answer, the notice in the DM): the installed package is kept
    as written (`extensions.bundle` is `json`, migration 0395, as jsonb sorts an object's keys) and a request's
    `returns` as `[name, value]` pairs (`storedReturns`). The person edits each value as a form's field, so the same
    tripwire as a form's applies (ADR 0276 §3A.1): a value whose name or fixed label names a password or a key, or
    typed like a table's field whose name or label does (`"accounts.apiKey"`), is refused when the package is read
    (`ato.bad_value`).

    The platform draws the request: a dialog on the web (loaded apart from the extension's page), the system's sheet on
    the phone. It shows who works, the request, the steps as they happen and the answer once it is whole (replies never
    stream, ADR 0010). A step is one line in the reader's words: a search of one of the extension's tables by that
    table's own name ("Searched Messages"), a refused call as one; no tool, table id or operation, and nothing else of
    the work. Stop is there from the first moment. The person may change the answer, each value in its field's own
    control with what the record holds now under it, then:

    - apply it: `apply` runs with `answer` in scope, as the person's own writes through the screen, checked as any of
      theirs, and a refusal keeps the answer with why;
    - try again with a note, the answer staying until the new one comes;
    - continue in the conversation with the agent;
    - close, which stops a run still working, as leaving the screen, a view change, a package update and a language
      change do: nobody would see its answer.

    `apply` runs only `set`, `data.insert`, `data.update`, `toast`, `refresh`, `open`, `close` and `if`, never with a
    `confirm`, a delete or a write the package marks sensitive (refused when the package is read, `ato.bad_apply`, and
    again while it runs): applying is the person's yes, and nothing else asks while the dialog is open. A Composer can
    hold the answer as a draft (`bind`, §4); a send clears it only if it still holds what was sent.

    The run is a short background run of that agent with the person behind it (a person's run, relayed: `authority.ts`,
    ADR 0053), in a hidden room of that agent and person (`screen|a:<agent>|p:<person>`, in no list, search or DM). Its
    context is its own, not a conversation's: the workspace's context, the agent's, the extension's notes on its tools,
    the record in an outside-data block (`untrustedBlock`) with only the fields the person sees
    (`personExtensionAccess`: every member reads every table until a workspace gives roles in a package), on a try
    again its earlier answer and the person's note, and the request. Its tools are only that install's finds and the
    answer, all in hand from the start (`screenRunPolicy`): it writes nothing, reaches nobody, and uses neither the
    web, connections, messages nor the computer's own tools, the owner's local servers included. Its finds read as the
    person, through the same `personExtensionAccess`: a table they can't read, or a filter or search through a field
    hidden from them, is refused, and such fields are left out of the records a find returns. Acting through the
    agent's tools and approvals stays with `ask`, in a conversation. Its steps go only to that person, who may watch
    their own room although no access check would let them read it (`ownScreenRoom`, ADR 0010). Budget, plan and the
    workspace's standing are checked before it starts and on every call. It waits on none of them, nor on a provider's
    outage or a computer that drops: it ends with why (`budget`, `plan`, `person_limit`, `paused`, `agent_away`).
    Continuing in the conversation goes once, as a notice in the person's DM with the agent that wakes nobody, with the
    screen's request and the agent's answer in it as outside data, never as the person's words (the screen builds the
    request from the records): the agent reads what it did there when the person writes. To plan usage it is a
    person's use, told by its room, which lasts as long as the run (the ledger's row goes after 7 days).

    The agent must read the extension (a level on that install, §7) and the record's table must be open to agents; a
    person who can ask none is told so before anything goes out, and offered to give access where they may, after
    which the same request starts. 2 run at once per person and extension and 30 an hour per person (counted under a
    lock per person), for 180 seconds (a deadline job stops one) and 16 model calls, with a request of up to 2,000
    characters and a note of 500. The requests' ledger (`extension_agent_runs`, with `org_id`, migration 0394) keeps a
    row 7 days after it ends. Installing a package with `agent.run` shows that it asks agents to work in place
    (`agentRuns`), and an update that adds it asks again.

    Not built: an agent field's working sign, a line of what agents did on a record, and starting work by dragging a
    card to an agent. A screen run never acts on its own, and an extension never builds an agent loop of its own.

## Consequences

- Installing an extension can't run anything: the most a package can do is show screens and keep records within its
  limits, and what it may do is shown first, computed rather than claimed.
- An extension looks and behaves like the product on the web, the desktop and the phone, in the person's language
  and theme, with the design system's accessibility. It needs no server of the publisher's: a self-host gets it with
  Postgres only.
- A package can come with its own records (a catalog, an FAQ, a training library), read in each person's language
  and kept by no workspace: changing them is shipping a new version.
- Agents work with the same records under the same rules as people, through the gateways that already check grants,
  approvals and outside text; nothing new holds a key.
- An agent can work on a screen's record while the person stays on it, and nothing changes until they apply its
  answer: the run writes nothing and reads only that extension, with the person's access.
- What can be built is what the components can do: CRMs, support desks, trackers, boards, reports and video courses,
  but not a video editor or a canvas of its own. Those wait for the computer's part (§10) or for new components,
  which ship with the platform as a new version of Ato.
- The components, their props, the actions and the functions are a public contract: a version only grows, and
  anything removed needs a new dated version and a year's notice.
- Records are JSON in one table, found by folded text and filtered inside the JSON: enough within the limits above.
  Heavier use will need indexes per field, a later change.
