# Building extensions

An extension adds screens to a workspace, and gives its agents tools to work with the same data. A CRM, a support
desk, a hiring pipeline, an inventory: its pages appear under its name in the sidebar, people use them like any other
screen, and the agents a workspace grants it can find, create and change its records.

An extension is a `.agentes` file: a zip of JSON and text written in **Ato**, the language of agentes.chat's screens.
Nothing in it is code. The platform reads the package, draws its screens with its own components (they look like the
rest of the app, in the person's language, light or dark, on the web and on the phone), keeps its records, and turns
its tables into tools for agents. The decision behind it is [ADR 0275](adr/0275-extensions-agentes-packages.md).

Eight complete examples live in [`examples/extensions`](../examples/extensions): `crm` (a pipeline board, contacts, an
overview, and an agent that suggests a deal's next step [in place](#agents-working-in-place)), `support` (an inbox of
tickets with their conversations, where agents draft a reply or suggest a priority right on the ticket), `hiring`
(jobs, candidates on a board, their interviews and each candidate's timeline of notes, with agents that screen a
candidate, sum up the feedback and prepare interview questions in place), `courses` (video courses that
[come with the package](#content-that-comes-with-the-package): each lesson is a [video](#videos) that saves where each
person stopped), `expenses` (expenses filed with their receipts, approved on a board where every move asks first,
reports by category, person and month, and a policy that comes with the package and flags what goes over, with an agent
that checks an expense against it and answers a question about it in place), `projects` (a board, a filtered list,
updates and an overview per project, with tasks people hand to agents and ask them about in place), `knowledge`
(articles that come with the package and read in both languages, "Did this help?" votes, an agent that answers a
question about the article on screen, questions answered by people and agents, and a page of what helps) and `github`
(the repositories a team watches, read from GitHub's API through an [outside service](#outside-services) with a token
kept in the workspace's Vault: open pull requests with their checks, workflow runs, issues, and re-running a failed run,
which asks first). Between them they use every component, action, event and confirmation option.

## What the platform guarantees

These hold for every package, whoever made it:

- **Nothing runs.** A package holds JSON and text only. Its formulas run in our own evaluator, which can't reach
  anything a formula didn't name, and every evaluation has a budget.
- **What it can do is shown before it is installed**, computed from its content, never declared by it: its tables and
  what agents may do in each, what people may write from its screens, whether it opens web addresses, plays videos,
  writes to agents or asks them to work in place, and its sensitive operations. An update that can do more asks
  again, only for what is new.
- **It writes only what its screens write.** The operations its screens' actions perform, with the fields they set,
  are all a person can do to its data. Agents get their own tools, under the grants a workspace gives them.
- **Sensitive operations are confirmed.** A person confirms each one; an agent's call waits for a person's approval.
- **Links and messages go through the person.** A link shows its whole address before it opens; `ask` puts its text
  in the agent's message field and the person sends it, or doesn't.
- **An agent working in place writes nothing.** It reads only this extension, with the access of the person who asked,
  and only that person sees its answer until they apply it.
- **A video plays only when the person presses play.** Until then it's a cover the app draws and nothing is fetched. A
  file's whole address is on its cover; a video site plays in a page of the server's own, which can show only
  YouTube's, Vimeo's and Loom's players.
- **Outside services are reached only by the server.** A package reaches only the hosts its `connections.json` names,
  only with the calls it declares there. Our server makes every request, keeps the keys in the workspace's Vault and
  gives screens and agents the answer mapped to the fields a call keeps: no key, free address or raw answer ever
  reaches a browser, a phone or the package.
- **Everything has a limit** (see [Limits](#limits)), and a package past one is refused with the limit named, never
  cut short.

## Quick start

Start from an example:

```sh
cp -r examples/extensions/crm my-crm
# change "id" in my-crm/extension.json to your own, like "yourcompany.crm"
bun run ato check my-crm
bun run ato pack my-crm
```

`check` reads the folder exactly as an install reads a package and lists every problem, each with its file and the
path inside it (`views/deal.json root.children[2].on.press.params.id`). `pack` checks it, then writes
`<id>-<version>.agentes`. Install it in **Settings › Extensions › Install extension**, from the file or from a
public `https://` address where you publish it. Then open **Agents that use it** to pick the agents that may work
with its records.

To ship a new version, raise `version` in `extension.json`, pack again and install the new file over the old one: the
records and the agents' access stay.

## The package

```
extension.json         the manifest (required)
data/schema.json       its tables
data/content/<t>.json  the records a content table comes with (see Content that comes with the package)
connections.json       the outside services it reaches and the calls it makes there (see Outside services)
views/<name>.json      its screens, one per file
locales/<tag>.json     its texts, one file per language
agents.md              what agents with access should know
README.md              shown when someone installs it
README.<tag>.md        the README in one of its languages (README.pt-BR.md), shown instead to who reads that one
LICENSE                shown when someone installs it (also LICENSE.md, LICENSE.txt)
signature.json         the publisher's signature (see Signing)
```

A README in another language is shown to people who read it, through the same fallbacks as its texts (`pt` reads
`README.pt-BR.md`), and `README.md` to everyone else. Its tag must be one of the package's languages: a `locales/`
file or its `defaultLocale`.

Any other file is refused, so a package carries nothing the platform doesn't read. Files an operating system adds to
an archive (`__MACOSX/`, `.DS_Store`, `._*`, `Thumbs.db`) are dropped, and one folder around everything (what
"compress folder" makes) is taken off. Text files are UTF-8.

A view's name is its file's name: lowercase letters, digits and dashes, starting with a letter (`pipeline`,
`new-deal`). The same goes for tables. Fields, state keys, params and option ids are a letter, then letters, digits or
`_` (`company`, `nextStep`, `close_date`).

## extension.json

```json
{
  "ato": "2026-12",
  "id": "acme.crm",
  "version": "1.0.0",
  "name": { "t": "extension.name" },
  "description": { "t": "extension.description" },
  "publisher": { "name": "Acme", "url": "https://acme.example", "email": "extensions@acme.example" },
  "icon": "board",
  "defaultLocale": "en",
  "pages": [
    { "view": "pipeline", "label": { "t": "nav.pipeline" }, "icon": "board" },
    { "view": "contacts", "label": { "t": "nav.contacts" }, "icon": "people" }
  ],
  "sensitive": ["deals.delete", "contacts.delete"],
  "homepage": "https://acme.example/crm",
  "license": "MIT"
}
```

| Key | |
| --- | --- |
| `ato` | The version of Ato the package is written in. The current one is `2026-12`. |
| `id` | Lowercase words joined by dots, at least two: `acme.crm`, `example.support-desk`. It is what makes a new version an update of an install, so keep it. |
| `version` | Semantic: `1.2.0`, `2.0.0-beta.1`. An update needs a newer one. |
| `name`, `description` | Up to 60 and 400 characters. A text or `{ "t": key }`. |
| `publisher` | `name` (required, up to 80 characters), `url` and `email`. |
| `icon` | One of the [icons](#icons). |
| `defaultLocale` | The language texts fall back to. `en` when left out. |
| `pages` | Up to 12 views listed in the sidebar, in order: `view`, `label` and `icon`. A page's view takes no params. |
| `sensitive` | Operations that always ask: `table.insert`, `table.update` or `table.delete`. |
| `homepage`, `license` | Shown when someone installs it. |

## Texts and languages

Anywhere a text goes, it can be:

- a literal: `"Pipeline"` (a literal that starts with `=` is written `'=…`);
- a [formula](#formulas): `"=item.company"`;
- a text of the package's languages: `{ "t": "deals.count", "count": "=count(data.deals)" }`. The other keys are its
  parameters, literals or formulas.

Each language is a flat file, `locales/<tag>.json` (`en`, `pt-BR`, `es`, `zh-Hans`):

```json
{
  "pipeline.title": "Pipeline",
  "deals.count_one": "{count} open deal",
  "deals.count_other": "{count} open deals",
  "deal.created": "Deal with {company} created"
}
```

`{name}` takes a parameter; numbers come out in the person's language. With a `count` parameter, the plural form is
picked by the language's rules: `_one`, `_other`, and `_two`, `_few` or `_many` where the language has them. A `_zero`
form, when written, is used for a count of 0 in every language (`"No open deals"` rather than `"0 open deals"`).
A text is looked up in the person's language, then its base language (`pt` for `pt-BR`), then the package's default,
then English. Every key a package uses must exist in its default language; a key found nowhere shows as itself.

## Data: data/schema.json

```json
{
  "ato": "2026-12",
  "tables": {
    "deals": {
      "label": { "t": "deals.label" },
      "item": { "t": "deals.item" },
      "description": { "t": "deals.description" },
      "title": "company",
      "fields": {
        "company": { "type": "text", "label": { "t": "deals.company" }, "required": true, "max": 120 },
        "value": { "type": "money", "label": { "t": "deals.value" }, "min": 0 },
        "stage": {
          "type": "choice",
          "label": { "t": "deals.stage" },
          "required": true,
          "default": "lead",
          "options": [
            { "id": "lead", "label": { "t": "stage.lead" }, "tone": "neutral" },
            { "id": "won", "label": { "t": "stage.won" }, "tone": "success" },
            { "id": "lost", "label": { "t": "stage.lost" }, "tone": "danger" }
          ]
        },
        "owner": { "type": "person", "label": { "t": "deals.owner" } }
      },
      "agents": { "read": true, "write": true, "delete": true }
    }
  }
}
```

A table has a `label` (the table's name), an `item` (one record's name: "Deal"), an optional `description`, a `title`
(the text field that names a record in lists, searches and agents' answers), its `fields`, `agents`, and `content` when
its records [come with the package](#content-that-comes-with-the-package).

| Field type | Holds |
| --- | --- |
| `text` | Text, up to `max` characters (2,000 when left out, 20,000 at most); `min` is its shortest; `multiline` for several lines in forms. |
| `number`, `money` | A number between `min` and `max`. `money` keeps two decimals and takes a `currency` (ISO 4217, `"BRL"`); without one it is in the workspace's currency (its time zone's country's), the same for every member. |
| `boolean` | True or false. |
| `date`, `datetime` | `2026-12-04`, or an ISO date and time (kept in UTC). |
| `choice` | One of its `options` (up to 50): `{ id, label, tone }`. |
| `person`, `agent` | The id of a person or an agent of the workspace. |
| `email`, `url`, `phone` | An email address, an `http`/`https` address, a phone number. On a screen each is a link: an email or a phone number opens the person's own mail or phone app with nothing written in it; an address opens after the app shows it whole. |

Any field may be `required`, have a `default`, a `label` and a `description` (which agents read). Every record also
has `id`, `createdAt`, `updatedAt`, `createdBy` and `updatedBy`, which the platform writes; a field can't take those
names, nor `why`.

**What agents may do.** `agents` says what any agent with access may do in the table: `read` and `write` are on when
left out, `delete` only when `true`. `"agents": { "read": false }` keeps a table from agents entirely.

**Tones.** A choice option, a status, a notice or a text may have a tone: `neutral`, `info`, `success`, `warning` or
`danger`. It is drawn as the text's color, never as a filled label.

### Content that comes with the package

A table can come with its records, so the extension is useful the moment it is installed: a catalog, an FAQ, a price
list, a training library. The table says `"content": true`, and its records go in `data/content/<table>.json`:

```json
"lessons": {
  "label": { "t": "lessons.label" },
  "item": { "t": "lessons.item" },
  "title": "title",
  "content": true,
  "fields": {
    "course": { "type": "text", "label": { "t": "lessons.course" }, "required": true, "max": 64 },
    "title": { "type": "text", "label": { "t": "lessons.title" }, "required": true, "max": 160 },
    "video": { "type": "url", "label": { "t": "lessons.video" }, "required": true },
    "sequence": { "type": "number", "label": { "t": "lessons.sequence" }, "required": true, "min": 1 }
  }
}
```

```json
[
  {
    "id": "big-buck-bunny",
    "course": "storytelling",
    "sequence": 1,
    "title": { "t": "lesson.bigBuckBunny" },
    "video": "https://vimeo.com/1084537"
  },
  {
    "id": "spring",
    "course": "storytelling",
    "sequence": 2,
    "title": { "t": "lesson.spring" },
    "video": "https://www.youtube.com/watch?v=WhWc3b3KhnY"
  }
]
```

- **Each record** has an `id`, its key: lowercase letters, digits and dashes, up to 64 (`intro`, `lesson-2`), unique in
  its table. Its other keys are the table's fields, checked as a write is (required fields, a choice's options, the
  bounds), and a field left out takes its `default`.
- **A text field's value may be a text of the package's languages**, `{ "t": key }` alone: each person reads it in
  their language. It is checked as every other text key, and the record is checked as each language reads it, so a
  title that fits in English but not in Portuguese is refused, the language named.
- **Nothing writes it**: not its screens (a `data.insert`, `data.update` or `data.delete` on it is refused when the
  package is read), not the API, not agents. Its `agents` may only let agents read it (`"agents": { "read": false }`
  keeps it from them), and they get only its `find` tool. It can't be in `sensitive`.
- **Queries read it as any table**: `id`, `where`, `search`, `order`, `limit`, `count` and `sum` give what they would
  if the records were written, in the person's language, and a search finds a record by its words in any of the
  package's languages. Left unordered, it comes in its file's order. Its `id` is its key, its `createdAt` and
  `updatedAt` are when the extension was installed or last updated, and its `createdBy` and `updatedBy` are the
  package, which no screen shows as a person.
- **Other tables point at it by its key**, in a text field: a lesson's progress keeps `"lesson": "=params.id"`, after
  `{ "open": "lesson", "params": { "id": "=item.id" } }` opened the lesson with its key.
- **It changes only with a new version**: install it over the old one and every open screen reads the new records.
  Installing says what comes with it, counted with each table's names ("Comes with 3 courses and 9 lessons": its
  `item` for one, its `label` for more), and an update that only changes the records asks for nothing new.

A content file holds up to 500 records and 2 MB, a record up to 32 KB, and the files count toward the package's size.

## Views

A view is one screen, `views/<name>.json`:

```json
{
  "ato": "2026-12",
  "title": "=data.deal.company",
  "presentation": "sheet",
  "params": ["id"],
  "state": { "editing": false },
  "data": { "deal": { "from": "deals", "id": "=params.id" } },
  "root": { "type": "Page", "title": "=data.deal.company ?? ''", "children": [] }
}
```

| Key | |
| --- | --- |
| `presentation` | How it opens: `page` (with its own address), `sheet` (over the page) or `dialog`. A view in `pages` is a page; `open` shows a view that names none as a sheet, so a screen people go to (a project, an article) says `page`. |
| `params` | Up to 10 names the view opens with: `"=params.id"`. |
| `state` | Its own values and where each starts. Inputs write them (`bind`), actions change them (`set`). |
| `data` | Its live queries, by name: `"=data.deals"`. |
| `root` | Its tree of components. |

A view shows once its queries have loaded, and stays current: when someone changes a record of a table it reads,
the query runs again.

**Params are plain values**: text, a number, true or false, or null. A page keeps them in its address, which a link
copies and history keeps, so a param names a record (its id) and the view reads the record itself
(`"data": { "deal": { "from": "deals", "id": "=params.id" } }`).

### Queries

```json
"data": {
  "open": {
    "from": "deals",
    "where": { "stage": { "in": ["lead", "qualified"] }, "owner": "=state.owner" },
    "search": "=state.q",
    "order": "updatedAt",
    "desc": true,
    "limit": 200
  },
  "total": { "from": "deals", "where": { "stage": "won" }, "sum": "value" }
}
```

| Key | |
| --- | --- |
| `from` | The table. |
| `id` | One record by its id: the query gives that record, or null. Takes no other key. |
| `where` | `field: value` (equal) or `field: { op: value }`, with `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in` (a list), `contains` (text) or `empty` (true or false). A condition whose value comes out empty is left out, so `"owner": "=state.owner"` filters only once an owner is picked. |
| `search` | Words to find in the record's title and text fields (case and accents ignored). |
| `order`, `desc` | The field to sort by, and whether descending. |
| `limit` | Up to 500 (100 when left out). |
| `count` | `true`: the query gives how many records match. |
| `sum` | A number or money field: the query gives its sum over the matches. |

A query's formulas may read `state`, `params` and `user`, not other queries.

### Components

Every component has a `type`, takes only its listed props, and may have `visible` (a formula; false hides it). Props
marked *per item* are formulas that read `item` (and `index`), once for each element of `items`.

**Layout**

| Component | Props |
| --- | --- |
| `Page` | `title` (required), `subtitle`, `actions` (Buttons and Menus; a Menu shows after the Buttons), `children` |
| `Section` | `title`, `description`, `actions`, `children` |
| `Stack` | `direction` (`vertical`, `horizontal`), `gap` (`none`, `small`, `medium`, `large`), `align` (`start`, `center`, `end`, `stretch`), `justify` (`start`, `center`, `end`, `between`), `wrap`, `children` |
| `Columns` | `children`, side by side |
| `Split` | `main` and `side`, one component each |
| `Divider` | |
| `Tabs` | `tabs` (up to 8 of `{ id, label, children }`), `bind` (a state key holding the open tab's id) |

**Content**

| Component | Props |
| --- | --- |
| `Text` | `value` (required), `style` (`body`, `strong`, `muted`, `caption`, `title`, `heading`, `code`), `tone`, `lines` (cut after that many) |
| `Field` | One field of a record, drawn by its type: `record`, `table`, `field` |
| `Status` | `text` and `tone`; or `field` (`"deals.stage"`) and `value`, which shows the option's label in its tone |
| `Person` | `id`, `kind` (`person`, `agent`), `caption` |
| `Notice` | `text` (required), `title`, `tone` |
| `Empty` | `title` (required), `text`, `icon`, `action` (a Button). Where it sits decides its look: a page's only part is the page's empty state, centered, with the button as you drew it; anywhere else (a section, a column, a side, a tab, a list's `empty`, a sheet or a dialog) it is one quiet line on that container's edge, its text under it and its button a small text button. The apps don't draw the `icon`: the words carry it |
| `Stats` | `items`: up to 6 of `{ label, value, note, tone }`, never fewer than two to a line |
| `Chart` | `kind` (`bars`, `line`, `rank`, `funnel`, `share`), `items`, `label` and `value` per item, `title`, `format` (`number`, `money` in the workspace's currency, with its cents whenever a value has any: `349,90`, never `349,9`; `percent` of a share from 0 to 1), `unit` (a word for plain numbers), `note`. With no items, or every value 0, the app says there is no data to show yet, under the title, without the `note` |
| `Detail` | A record's fields with their labels: `record`, `table`, `fields` (names, in order); a field with nothing in it is left out |

**Media**

| Component | Props | Events |
| --- | --- | --- |
| `Video` | `source` (required: a video file's https address, on a named host, not an IP address or `localhost`), `title`, `start` (seconds), `poster` (a `.jpg`, `.png` or `.webp` at an https address, for its cover) | `progress`, `end` (read `position`, `duration`, `percent`; see [Videos](#videos)) |
| `Embed` | `source` (required: a YouTube, Vimeo or Loom address), `title`, `start` (seconds) | `progress`, `end` |

**Collections**

| Component | Props | Events |
| --- | --- | --- |
| `List` | `items`; per item `title` (required), `subtitle`, `meta`; `leading` (`person`, `agent` per item, or `icon`); `status` (as `Status`, per item); `empty` (a component shown with no items) | `press` |
| `Table` | `items`, `table`, `columns` (up to 12 of `{ field, label, value per item, align }`), `empty` | `press` |
| `Kanban` | `items`, `table`, `group` (a choice field: one column per option), `columns` (the option ids to show, in order), `card` (`title`, `subtitle`, `meta`, per item; `person` or `agent`, per item, whose face it shows), `total` (under each column's name; reads `column`: `{ id, label, items, count }`), `empty` | `press`, `move` (reads `item` and `to`, the option id it was dropped on) |
| `Thread` | `items`; per item `text` (required), `author`, `authorKind` (`person`, `agent`, `contact`), `name` (only the words shown: the face is always the author's), `tag` (a word after the name, muted: "Call"), `time`, `mine`; `empty` | |

**Inputs**

| Component | Props | Events |
| --- | --- | --- |
| `Button` | `label` (required), `icon`, `variant` (`primary`, `secondary`, `ghost`, `danger`), `disabled` | `press` (required) |
| `Menu` | `label`, `icon`, `items` (up to 20 of `{ label, icon, tone (neutral, danger), visible }`, each with its own `press`) | |
| `SearchField` | `bind` (required), `placeholder` | |
| `Segmented` | `bind` (required); `options` (up to 50 of `{ value, label }`) or `field` (a choice, `"deals.stage"`); `all` (the label of a first option with no value) | `change` (reads `value`) |
| `Select` | as `Segmented`, plus `label` and `placeholder` | `change` |
| `Toggle` | `bind` (required), `label` (required) | `change` |
| `Form` | `table`; `record` (a record to change: its values fill the form); `fields` (required); `submit` (the button's label); `submitTone` (`primary`, the default, or `danger` for a step that takes something away: "Reject") | `submit` (required; reads `form`, the values) |
| `Composer` | `placeholder`, `submit`, `bind` (a state key holding its text, so an action can put a draft there; sending clears it) | `submit` (required; reads `value`, the text written) |

A form's `fields` are the table's field names (`"company"`, or `{ "field": "company", "label": …, "placeholder": …,
"multiline": …, "required": … }` to change how it asks), drawn by their types and checked as the server will check
them, or fields of its own, which the table doesn't have: `{ "key": "note", "type": "text", "label": … }` (with
`placeholder`, `multiline`, `required`, `options` of `{ value, label }` for a choice, and a starting `value`).

A thread's message shows its author's face (a person or an agent of the workspace by `author`; a contact by its
`name`), so the same person looks the same in every message whatever `name` says; put what kind of message it is in
`tag`, not in the name. Its `time` reads as the chat's: the clock today ("10:54"), the day and the clock this year
("Dec 4, 10:54"), the year too before that.

#### Icons

`plus`, `check`, `close`, `edit`, `trash`, `search`, `filter`, `calendar`, `clock`, `person`, `people`, `mail`,
`phone`, `message`, `send`, `reply`, `link`, `external`, `copy`, `refresh`, `more`, `star`, `flag`, `chart`, `table`,
`list`, `board`, `inbox`, `bell`, `file`, `note`, `archive`, `lock`, `key`, `bolt`, `sparkle`, `info`, `help`,
`alert`, `money`, `wallet`, `globe`, `home`, `settings`, `puzzle`, `play`. Each app draws them its own way.

#### On a phone

The phone app draws the same views with its own parts, so a screen written once works there too:

- A page is a screen of its own, listed under the extension's name on the app's You page. A `Page`'s buttons go in
  the bar: the `primary` one as its icon (or its label when it names no icon), every other button and each `Menu`'s
  choices in one "…" menu. Give the main action an icon.
- A `sheet` is a screen pushed over the page; a `dialog` is a sheet that rises from the bottom. Going back closes it,
  as `close` does.
- A `Table` becomes a list: its first column is each row's title, the first `Status` column (or else the first column
  aligned to the end, like an amount) sits at the row's end, and the other columns follow the title on one line. Put
  what names the record first.
- `Columns` and `Split` stack, a `Kanban`'s columns follow one another, and a card moves with a long press. A
  `Stack` with a search or a choice puts each control on its own line.
- A `List` row's or a `Kanban` card's `meta` goes under its words, so its title keeps the row: the row's end keeps only
  its `status` (a list) or its person (a board).
- A `date` is picked in two steps, its month and then its day; a `datetime` adds the time, by half hours.
- A `Video` plays in the system's player and an `Embed` in the site's player, both the screen's width at 16:9; leaving
  the screen pauses them.

### Events and actions

An event (`"on": { "press": … }`) runs one action or a list of up to 20, in order. An action is an object with one
verb:

| Action | Does |
| --- | --- |
| `{ "set": { "editing": true } }` | Changes state keys. |
| `{ "open": "deal", "params": { "id": "=item.id" }, "as": "sheet" }` | Opens a view; `as` overrides its `presentation`. |
| `{ "close": true }` | Closes this sheet or dialog, or goes back from a page. |
| `{ "toast": { "t": "deal.created" }, "tone": "success" }` | Shows a short message: `neutral`, `success` or `danger`. |
| `{ "data.insert": "deals", "values": { "stage": "lead" } }` | Creates a record. In a form's `submit`, `"values": "=form"` takes the form's fields. |
| `{ "data.update": "deals", "id": "=params.id", "values": { "stage": "won" } }` | Changes a record's fields. |
| `{ "data.delete": "deals", "id": "=params.id" }` | Deletes a record. |
| `{ "ask": "Summarize this deal", "agent": "=state.agent" }` | Opens a conversation with the agent (by id or handle) with the text in its message field, for the person to send. Left out, an agent that can read the extension's records gets it: the one of the conversation the screen is in, the workspace's right hand, or the first by name. When the agent can't read them, the person is told first and may give it access or ask anyway. |
| `{ "agent.run": "Draft a reply", "table": "tickets", "id": "=params.id", "returns": "messages.body", "apply": { "set": { "reply": "=answer" } } }` | Asks an agent to work on it here. The person sees the answer, can change it, and decides what `apply` does with it. See [Agents working in place](#agents-working-in-place). |
| `{ "link": "=item.website" }` | Opens an `http`/`https` address in a new tab, after showing it. |
| `{ "copy": "=item.email" }` | Copies a text. |
| `{ "refresh": true }` | Runs the view's queries again (or `["deals"]`, only those). |
| `{ "if": "=state.q != ''", "then": […], "else": […] }` | Runs one list or the other. |
| `{ "call": "tracker.close", "params": { "number": "=params.number" }, "failed": […] }` | Makes one of the package's [outside service](#outside-services) calls through the server; a write that is sensitive asks first. If it fails, the actions in `failed` run instead of the rest, with `failure`. See [The call action](#the-call-action). |

After a `data.insert` or `data.update`, the next actions read `result`, the record as saved: `"=result.company"` (after
a `call`, its answer). If a write is refused (a required field left empty, a value of the wrong type), the actions
after it don't run: a form shows each problem under its field, and anywhere else the person sees what went wrong.

Any action may carry `"confirm"`, a question asked before it runs:
`{ "data.delete": "deals", "id": "=params.id", "confirm": { "t": "deal.deleteConfirm" } }`. A delete, or an operation
in `sensitive`, asks even without one, in the app's own words, naming the record by its table's `title` field when the
screen has it. With `confirm`, an action may also say what happens (`confirmText`, a sentence under the question), put
its verb on the button (`confirmLabel`: "Hire", instead of "Continue") and set the button's tone (`confirmTone`:
`danger` for a step that takes something away, `neutral` otherwise; a delete is `danger` unless it says `neutral`):

```json
{
  "data.update": "jobs",
  "id": "=params.id",
  "values": { "status": "closed" },
  "confirm": { "t": "job.closeConfirm" },
  "confirmText": { "t": "job.closeConfirmText" },
  "confirmLabel": { "t": "job.close" },
  "confirmTone": "danger"
}
```

They go only with `confirm`. While the question is open, the button that asked keeps its words: it shows work once
the person says yes.

**What a package can write is what its actions write.** The platform collects the `data.*` actions of every view
(`deals.update` with the fields they set; with `"=form"`, the form's fields; an `agent.run`'s `apply` included), shows
them when the extension is installed, and refuses any other write from a person. A field no action sets can be
changed only by agents with access, if the table lets them.

### Videos

`Video` plays a video file and `Embed` a video on YouTube, Vimeo or Loom. Both start as a cover the app draws, with
the title, where the video comes from and where it starts, and nothing is fetched until the person presses play. A file
plays in the app's own player; a site's video plays in that site's player, inside a page of the server's own. A
lesson that saves where each person stopped:

```json
{
  "type": "Embed",
  "source": "=data.lesson.video",
  "title": "=data.lesson.title",
  "start": "=first(data.mine).percent == 100 || (first(data.mine).position ?? 0) < 5 ? null : first(data.mine).position",
  "on": {
    "progress": {
      "if": "=first(data.mine)",
      "then": {
        "data.update": "progress",
        "id": "=first(data.mine).id",
        "values": { "position": "=position", "duration": "=duration", "percent": "=percent" }
      },
      "else": {
        "data.insert": "progress",
        "values": {
          "lesson": "=params.id",
          "person": "=user.id",
          "position": "=position",
          "duration": "=duration",
          "percent": "=percent"
        }
      }
    },
    "end": { "toast": { "t": "lesson.finished" }, "tone": "success" }
  }
}
```

`mine` is the view's query of the person's progress in this lesson,
`{ "from": "progress", "where": { "lesson": "=params.id", "person": "=user.id" }, "limit": 1 }`: the lesson starts
where the person stopped, or from the start once they finished it, or when they stopped in its first 5 seconds (a
video barely begun is better seen from its start than a few seconds in).

**The cover's picture.** A site's video gets its own thumbnail on its cover, and a `Video` the picture its `poster`
names. The app never fetches either itself: the server does, in the person's place, asking the site with the video's
id alone (never the address as the package wrote it) or the poster's address, with nothing of the person (no cookie,
no address or referrer of theirs), and makes the picture small again before the app shows it. Until it arrives, and
when there is none, the cover keeps its plain look, the same size, so nothing moves. A `poster` written in the package
is checked as a `source` is (`ato.bad_video`); one from a formula that isn't a picture's address is left out.

**What plays.** A `Video`'s `source` is the `https://` address of a file whose path ends in `.mp4`, `.webm`, `.mov`,
`.m4v`, `.ogg` or `.ogv` (a query is fine: `https://cdn.acme.example/intro.mp4?token=…`), on a named host: an IP
address or `localhost` is refused. An `Embed`'s is a video's address as copied from the browser:

| Site | Addresses | Its own start |
| --- | --- | --- |
| YouTube | `youtube.com/watch?v=<id>`, `youtu.be/<id>`, `youtube.com/shorts/<id>`, `/live/<id>` and `/embed/<id>` (also on `m.youtube.com` and `youtube-nocookie.com`) | `t=1m30s` or `start=90` |
| Vimeo | `vimeo.com/<id>`, `vimeo.com/<id>/<hash>` (an unlisted video), `player.vimeo.com/video/<id>?h=<hash>`, `vimeo.com/channels/<name>/<id>`, `vimeo.com/groups/<name>/videos/<id>` | `#t=1m2s` |
| Loom | `loom.com/share/<id>` (with the video's title before the id, too), `loom.com/embed/<id>` | none |

A playlist, a channel, a showcase or another site is not a video. A `source` written in the package (a literal, or a
`{ "t": key }` text, checked in each of its languages) that isn't one is refused when the package is read, and when
it is the other component's, the problem says so. One from a formula, such as a record's field, is read when the
screen draws it: if it can't play, the app says so and what plays there (both kinds, for an address that is neither a
video file nor on one of the three sites), and offers **Open address**, which shows the whole address before it opens.

**Where it starts.** `start` is a number of seconds, from 0 to 86,400. A number there wins, 0 included; when `start`
is left out or comes out empty, the address's own start counts (`#t=30` on a file), else 0.

**When the events run.** `progress` saves where the person is: after every 10 seconds of playing, on a pause, at the
end, when the person leaves the video and when the app goes out of sight or away (the web page hidden, reloaded or
closed; the phone app sent to the background), each time only if it moved since the last save. `end` runs once when
the video ends, and again after a replay. Both read:

- `position`: where the video is, in whole seconds (its length, at the end);
- `duration`: its length in whole seconds, 0 while it isn't known;
- `percent`: how far the person got, from 0 to 100 (100 at the end). Show it with `percent(percent / 100)`:
  `percent()`, like a `Chart`'s `percent` format, takes a share from 0 to 1.

**What they may do.** Nobody pressed anything when `progress` runs, so nothing in it may stop to ask: it takes only
`data.insert`, `data.update` and `if`, never `confirm`, and an operation it writes can't be in `sensitive` (the package
is refused). `end` takes any action, as a press does. A video's runs go one at a time, in order, and each reads the
view's queries again first, so the second save finds the record the first one created. The save as the app goes away
reads them as the screen shows them instead, so it leaves before the page can be gone (unless the screen is still
reading them after a save), and a video's saves are sent so that they land even if the page closes on the way. They read
`state` as it was when the video last reported, so a view that picks its video with state still saves the one that
played. When the screen closes, the last save still runs: then only `data.insert`, `data.update` and `if` run, so a
`toast` in a late `end` is skipped.

**Loom.** Loom's player says nothing back: its videos play, but without `progress`, `end` or a start. Since one can't
be paused from outside, another video or a voice message starting puts it back to its cover.

Installing shows whether an extension plays video files (`Video`) or a site's videos (`Embed`), and an update that
adds one asks again. On a phone, a `Video` plays in the system's player and an `Embed` in the site's (see
[On a phone](#on-a-phone)). The `courses` example uses both: a lesson is an `Embed` when its address is on one of the
three sites and a `Video` otherwise (each `visible` by the address), and starts again where the person stopped.

## Formulas

A text that starts with `=` is a formula, like a spreadsheet's: `"=count(data.deals) + ' open'"`,
`"=item.value >= 1000 ? 'big' : 'small'"`.

- **Values**: numbers, `'text'` or `"text"`, `true`, `false`, `null`, lists `[1, 2]` and objects `{ a: 1 }`.
- **Names**: `state`, `data`, `params`, `user` (`user.id`, `user.name`), and where a component or an event gives them:
  `item` and `index` (each element of a collection), `form` (a form's values), `value` (what an input or a composer
  gave), `to` (where a card was dropped), `column` (a board's column), `result` (the record a write saved, or a
  call's answer), `failure` (why a call failed, in its `failed` actions), `position`, `duration` and `percent` (a
  video's `progress` and `end`), `answer` (an agent's answer, in an `agent.run`'s `apply`).
- **Operators**: `.` and `[]` to read, `+` (also joins text), `-`, `*`, `/`, `%`, `==`, `!=`, `<`, `<=`, `>`, `>=`,
  `&&`, `||`, `!`, `??` (the right side when the left is null) and `? :`.
- Dates are ISO text: `'2026-12-04'`, `'2026-12-04T13:00:00Z'`.

List functions take, as their second argument, a formula with `it` for each element (`filter(data.deals, it.value >
1000)`) or a field's name in quotes (`sum(data.deals, 'value')`).

| | Functions |
| --- | --- |
| Lists | `count(list, cond?)`, `sum(list, value?)`, `avg`, `min`, `max`, `first(list, cond?)`, `last`, `filter(list, cond)`, `map(list, value)`, `sort(list, key?, 'desc'?)`, `slice(list, start, end?)`, `group(list, key, value?)` (gives `{ key, count, value, items }` per group), `unique(list, key?)`, `includes(list, value)`, `join(list, sep?)`, `isEmpty(v)`, `len(v)` |
| Text | `text(v)`, `upper`, `lower`, `trim`, `contains(text, part)` and `startsWith(text, part)` (case and accents ignored), `replace(text, find, by)`, `split(text, sep)` |
| Numbers | `round(n, digits?)`, `floor`, `ceil`, `abs`, `clamp(n, lo, hi)`, `ratio(part, whole)` (empty when whole is 0), `toNumber(v)` |
| Formatting | `number(n, digits?)`, `money(n, currency?)` (the workspace's currency when left out), `percent(n, digits?)`, `compact(n)`, `date(d, style?)` (`short`, `medium`, `long`, `time`, `datetime`, `month`, `weekday`), `ago(d)`, `plural(n, one, other)`, in the person's language and time zone |
| Dates | `today()`, `now()`, `daysBetween(a, b)`, `addDays(d, n)` |
| The package | `label(table, field, id)`, `tone(table, field, id)` and `order(table, field, id)` (its place, from 0, to sort by the field's own order) of a choice option, `person(id)` (a person's or an agent's name), `t(key, params?)` (a text of its languages) |
| Outside services | `problem(query, code?)` (a call query's [problem](#problems), or null; with a code, whether it's that one), `loading(query)` (true while a query reads for an input it has no answer for yet) |

A formula that goes wrong (a wrong type, a missing value) gives an empty value instead of breaking the screen, and
each one has a budget: 2,000 characters written, nesting 48 deep, 50,000 steps.

## Outside services

A package may reach up to four outside services: APIs it reads, or where it changes something for people. It declares
each one in `connections.json`, with every call it may make there. Only our server makes the calls: a screen or an
agent names a declared call and gives its values, and the server builds exactly the request the declaration allows,
adds the workspace's key from its Vault, sends it to the declared host and gives back the answer mapped to the fields
the call keeps, or a [problem](#problems). The decision behind it is [ADR 0276](adr/0276-extension-connections.md),
and the [`github`](../examples/extensions/github) example shows it at work.

This version builds a key pasted once for the workspace, sent in a header, to a host the package names. The file has
room for more (a host each workspace sets, each person's own account, signing in to the service, linking a service's
own accounts); until a version builds one, `check` refuses it with `ato.not_supported`, so a package never asks for
what the platform can't do yet.

### connections.json

```json
{
  "ato": "2026-12",
  "connections": {
    "tracker": {
      "label": { "t": "tracker.label" },
      "host": "api.example.com",
      "headers": { "Example-Version": "2026-01" },
      "credentials": {
        "workspace": {
          "get": "paste",
          "parts": { "token": { "label": { "t": "tracker.token" } } },
          "send": [{ "header": "Authorization", "scheme": "Bearer", "value": "{token}" }],
          "help": { "t": "tracker.keyHelp" },
          "url": "https://example.com/settings/tokens",
          "check": { "call": "me", "account": "name" }
        }
      },
      "calls": {
        "me": {
          "label": { "t": "calls.me" },
          "path": "/v1/me",
          "agents": false,
          "result": { "fields": { "name": "name" } }
        },
        "project": {
          "label": { "t": "calls.project" },
          "path": "/v1/projects/{project}",
          "params": { "project": { "type": "text", "max": 60, "label": { "t": "params.project" } } },
          "result": {
            "fields": {
              "name": "name",
              "openTasks": { "path": "open_tasks", "type": "number" },
              "url": { "path": "html_url", "type": "url" }
            }
          },
          "errors": { "not_found": { "t": "problems.projectNotFound" } }
        },
        "tasks": {
          "label": { "t": "calls.tasks" },
          "description": { "t": "calls.tasksAbout" },
          "path": "/v1/projects/{project}/tasks",
          "query": { "state": "open", "per_page": "50" },
          "params": {
            "project": { "type": "text", "max": 60, "label": { "t": "params.project" } },
            "assignee": { "type": "text", "max": 60, "label": { "t": "params.assignee" } }
          },
          "result": {
            "list": "items",
            "key": "number",
            "max": 50,
            "fields": {
              "number": { "path": "number", "type": "number" },
              "title": { "path": "title", "max": 200 },
              "assignee": "assignee.name",
              "due": { "path": "due_on", "type": "date" },
              "labels": { "path": "labels", "type": "texts", "item": "name" },
              "blocked": { "path": "blocked_by", "type": "present" }
            }
          }
        },
        "close": {
          "label": { "t": "calls.close" },
          "description": { "t": "calls.closeAbout" },
          "method": "POST",
          "path": "/v1/projects/{project}/tasks/{number}/close",
          "params": {
            "project": { "type": "text", "max": 60, "label": { "t": "params.project" } },
            "number": { "type": "number", "integer": true, "min": 1, "label": { "t": "params.number" } },
            "reason": { "type": "text", "choices": ["done", "duplicate"], "required": true }
          }
        }
      }
    }
  }
}
```

The file names the version of Ato it's written in, and its services by name:

| Key | |
| --- | --- |
| The name (`tracker`) | Lowercase letters and digits, up to 16, and not one of the package's tables: agents' tools start with it. |
| `label` | The service's name as people see it: in the review, in Settings and in its problems ("Tracker isn't answering"). |
| `host` | The one host its calls go to, a public name: `api.example.com`, lowercase, with no `https://`, port or path. One service per host. |
| `headers` | Up to 8 fixed headers every call sends, like an API's version: printable text, up to 256 characters each. Not one our server sets or one that would change where a request goes or what it does (`Host`, `Authorization`, `Cookie`, `User-Agent`, `Content-Type`, `Origin`, `Referer`, the method overrides, any `Proxy-*`, `X-Forwarded-*`, `Sec-*`, `CF-*` or `Agentes-*`), and not a key's header. |
| `credentials` | The key its calls need (see [Keys](#keys)). Without one, its calls go out with no key, to a public API. |
| `identity` | `true` on your own service: each call carries a signed statement of who is asking (see [Your own service: who is asking](#your-own-service-who-is-asking)). |
| `calls` | Up to 20, by name: a letter, then letters and digits, up to 24 (`tasks`, `closeTask`). |

**Hosts.** `check` refuses an address (`10.0.0.5`), a port, `localhost` and the names that only resolve inside a
network (`.local`, `.localhost`, `.internal`, `.lan`, `.home.arpa`, `.test`, `.example`, `.invalid`, `.corp`,
`.intranet`). On every call the server resolves the name again and won't connect to an address that isn't public; it
speaks only HTTPS, never follows a redirect (a 3xx answer is the problem `moved`) and never calls its own address.

### Keys

```json
"credentials": {
  "workspace": {
    "get": "paste",
    "parts": { "token": { "label": { "t": "tracker.token" } } },
    "send": [{ "header": "Authorization", "scheme": "Bearer", "value": "{token}" }],
    "help": { "t": "tracker.keyHelp" },
    "url": "https://example.com/settings/tokens",
    "check": { "call": "me", "account": "name" },
    "expiry": { "header": "Example-Token-Expires" }
  }
}
```

| Key | |
| --- | --- |
| `workspace` | The workspace's key: one for everyone, added by someone who manages credentials. |
| `get` | `paste`: they paste it once. |
| `parts` | What they paste: one part, `{ "label", "secret"?, "help"? }`, secret unless it says `"secret": false`. |
| `send` | Where it goes on every call: `{ "header", "scheme"?, "value" }`, `{token}` standing for the part. Above, `Authorization: Bearer <the key>`. |
| `help` | Up to 400 characters under the field: where to make the key and what access to give it. |
| `url` | The `https` page where the key is made, linked as "Where to get it". |
| `check` | A read that needs no values, made with the key before it is kept: if the service refuses the key, nothing is saved. `account` names a field of its record, shown as "Connected as …". |
| `expiry` | An answer header saying when the key stops working: an HTTP date, ISO 8601, `2027-03-01 09:00:00 UTC` or seconds since 1970. It's read on the check, then at most hourly. |

**Where people add it.** Once the extension is installed, its row in **Settings › Extensions** shows **Add key**.
Later, the row's menu › **Outside services** shows each service with "Connected as …", the key's last four
characters and when it was last used, with **Replace key**, **Remove** and **Who may use it**. Only people who manage
credentials add, pick or replace a key; **Use a saved key** picks a team key already in the Vault. A screen never asks
for a key: one that needs it says so (see [In views](#in-views)).

**What happens to it.**

- It's kept in the workspace's Vault, sealed, as a team key bound to this one service. A key added here is kept for
  the extension only (agents' commands on a computer never get it), and a key serves one extension's service at a
  time.
- It's sent only to the service's host, only where `send` puts it, and only by our server, opened in memory for one
  call. No browser or phone ever gets it (the apps show its last four characters), no log holds it, and an answer that
  echoes it back has it replaced by `[hidden]` before anything reads the answer.
- The Vault decides who may use it, at every call. People outside the key's audience there get the problem
  `key_not_shared`, and an agent uses it only when the Vault lets that agent use it.
- A key the service refuses is marked to reconnect, and the people who manage credentials hear it once; the next
  success clears it. Three days before a known expiry they get a notice, and another when it expires: from then on
  calls are refused until someone replaces the key.
- An update that sends the key another way, or to another host, removes it (see
  [The review and updates](#the-review-and-updates)), so a key never goes anywhere it wasn't saved for. Removing the
  extension deletes the keys added for it and unbinds the ones picked from the Vault.

Ask for a key made only for your extension, with only the access its calls need, and say how in `help` and in your
README: everyone in the key's audience, and the agents allowed to use it, act with it at the service.

### Calls

| Key | |
| --- | --- |
| `label` | What it does, up to 60 characters: an agent's tool, an approval card and a confirmation's button say it. |
| `description` | For agents, up to 400 characters: what it answers, or what it changes. |
| `method` | `GET`, the default, reads. `POST`, `PUT`, `PATCH` and `DELETE` write. |
| `path` | A template on the host, up to 12 segments: `/v1/projects/{project}/tasks`. A `{param}` fills a whole segment and its value is encoded, so a `/`, `?`, `#` or `%` in it never reaches another endpoint: `release/1.2` goes as `release%2F1.2`. No `.` or `..` segment, `//` or `/` at the end. |
| `query` | Up to 20 fixed entries, sent as written: `{ "per_page": "50" }`. |
| `params` | Up to 12 values a screen or an agent gives (below). |
| `result` | What a read keeps of the JSON answer (see [Results](#results)). A read needs one; a write without one answers only that it worked. |
| `sensitive` | Writes only, and `true` unless the write says `false`: a person confirms it on a screen, and an agent's call waits for a person's approval. |
| `agents` | `false` keeps it from agents, for a call only screens need (reading who the key signs in as). |
| `credential` | Whose key it uses. Today there is one, the workspace's, and it's the default. |
| `errors` | The package's own words for a [problem](#problems) of this call, up to 300 characters each: `{ "not_found": { "t": "problems.projectNotFound" } }`. |

A param:

| Key | |
| --- | --- |
| `type` | `text`, `number` or `boolean`. A path param is text or a number. |
| `in` | `path`, `query` or, for a write, `body`. Left out: `path` when the path names it, else `body` for a write and `query` for a read. |
| `required` | A path param always is. A query or body param is when it says `true`; an optional one left empty isn't sent. |
| `label` | Up to 60 characters: what agents and the review call it. |
| `max` | Text: its longest value (100 when left out, at most 500). A number: its highest. |
| `min`, `integer` | Numbers only: the lowest value, and whole numbers only. |
| `choices` | Text only: the only values it takes, up to 50. |

**What leaves.** Exactly the declared request: the method; `https://`, the host and the filled path; the fixed query
entries, then the query params given; for a write, its body params as one flat JSON object. Its headers are the
package's fixed ones, the key where `send` puts it, `Accept: application/json` (unless the package sets its own),
`User-Agent: agentes-extension/1 (<id>)`, `Agentes-Request-Id` (a new id for each request, also in the workspace's
audit log) and, to your own service, `Agentes-Identity`. Nothing about the person goes with it: no cookie, no IP
address, no name.

### Results

```json
"result": {
  "list": "items",
  "key": "number",
  "max": 50,
  "fields": {
    "number": { "path": "number", "type": "number" },
    "title": { "path": "title", "max": 200 },
    "assignee": "assignee.name",
    "labels": { "path": "labels", "type": "texts", "item": "name" },
    "blocked": { "path": "blocked_by", "type": "present" }
  }
}
```

A result is a **record**, `{ "at"?, "fields" }`: the object the answer is, or the one at `at` (`"resources.core"`).
Or it's a **list**, `{ "list", "key", "max"?, "fields" }`: the array at `list` (`""` when the answer is the array), its
first `max` items, at most 100. Each item gets an `id`, its `key` field as text; an item without one, or with one an
earlier item had, is left out.

A field is where its value is in the object, a path of up to 8 keys (`"assignee.name"`; a number reads an array's
element, `"labels.0.name"`), or `{ "path", "type"?, "item"?, "max"? }`. A result keeps up to 30 fields, each named with
a letter, then letters and digits, and never `id`.

| Type | Keeps |
| --- | --- |
| `text`, the default | A text, cut at `max` characters (500 when left out, at most 4,000); a number or true/false as text. |
| `number` | A number. |
| `boolean` | True or false. |
| `date` | A text that reads as a date, such as ISO 8601. |
| `url` | An `http` or `https` address. |
| `present` | Whether the answer has a value there: true or false. |
| `texts` | The texts of an array, up to 50 of 200 characters; `item` says where the text is in each element (`"name"`). |

A field the answer lacks, or that holds another type, is null (an empty list for `texts`), so a service adding or
dropping a field never breaks a screen. An answer that isn't JSON, or whose `at` isn't an object or `list` an array,
is the problem `bad_answer`, and so is a mapped value over 256 KB. What a call keeps is all anyone gets: screens and
agents never see the rest of the answer, and the audit log keeps none of it.

### In views

A view reads a call the way it reads a table, with a query whose `from` is `<connection>.<call>`:

```json
"data": {
  "project": { "from": "tracker.project", "params": { "project": "=params.project" } },
  "tasks": {
    "from": "tracker.tasks",
    "params": { "project": "=params.project", "assignee": "=state.assignee" },
    "when": "=state.tab == 'tasks'"
  }
}
```

| Key | |
| --- | --- |
| `from` | A read of this package, `<connection>.<call>`. A write runs only from [the `call` action](#the-call-action). |
| `params` | The call's values: literals, or formulas over `state`, `params` and `user` (and `item` with `each`). A required one that comes out empty sends nothing, and the query holds null. |
| `when` | A formula: the call is made only while it's true, and the query holds null otherwise. Use it on tabs, so a tab nobody opens costs nothing. |
| `each` | Another query of this view whose value is a list (of a table, or of a call, but not another `each`): one call per item, for its first 10, with `item` the item. |

`each` is how a page shows something from the service for each of a few records, like the open tasks of each project
the team follows:

```json
"followed": { "from": "projects", "order": "name", "limit": 10 },
"summaries": { "from": "tracker.project", "each": "followed", "params": { "project": "=item.slug" } }
```

A call query holds the record, or the list with each item's `id`, once it has answered. It holds null before then,
while `when` is false or a required value is empty, and when the call failed. With `each`, it holds one entry per
item, `{ of, value, problem }`: `of` is the item's `id`, `value` its answer or null, and `problem` its problem
(`{ code, status, retryAt }`) or null. A row finds its own with `first(data.summaries, it.of == item.id)`. When the
source reads again, entries whose values didn't change keep their answer and aren't asked again.

**When it reads.** With the view's first load (the view waits for it, as for a table), then only when its values
change, and on a `refresh`. Never on a timer, when the window comes back or when a table changes: an outside service
doesn't tell us when something changed there, and nothing polls it. Give the page a Refresh button,
`{ "refresh": true }` (or `["tasks"]`, those only). While a call query reads again, it keeps its last answer.

**When it fails.** A failed call never blanks the screen, and never passes for "nothing here". A view that reads a
call has a `Page` at its root, and the app puts up to two notices at the top of the page, one per service and
problem, most severe first, in the person's language ("Tracker refused the workspace's key. Someone who manages
credentials can reconnect it.") or in the call's `errors` words. An `each` gets a notice only when all its entries
failed the same way: one item's problem belongs to that item, so show it on its row.

Two formulas tell a view more:

- `problem('tasks')` is the query's problem, or null, and `problem('tasks', 'key_missing')` whether it's that one. A
  view that shows its own state for a problem gets no notice for it, like the `github` example's home page before a
  key is added: an `Empty` with `"visible": "=problem('key', 'key_missing')"` that says who adds it and where. Any
  other problem still gets its notice.
- `loading('tasks')` is true while a query reads for values it has no answer for yet (a tab just opened, a list
  whose source changed), so a list doesn't say "No tasks" while they're on their way:
  `"=loading('tasks') ? t('loading') : t('tasks.empty')"`.

Never draw a sign-in, or a field for a key: the app adds keys in Settings, and a screen that needs one says so.

### The call action

```json
{
  "call": "tracker.close",
  "params": { "project": "=params.project", "number": "=params.number", "reason": "done" },
  "failed": {
    "if": "=failure.code == 'forbidden'",
    "then": { "set": { "refused": true } },
    "else": { "toast": "=failure.text", "tone": "danger" }
  }
}
```

- A sensitive write asks first, in the app's own words: "Close the task on Tracker?" and "Tracker will be asked to do
  this now.", with the call's label on the button. It takes no `confirm` of its own.
- The actions after it read `result`, the answer as the call's `result` maps it (null for a write without one).
- If it fails, the actions after it don't run. With `failed`, those actions run instead, with `failure`:
  `{ code, status, retryAt, text }`, `text` being the problem in words (the call's `errors`, or the app's). Without
  `failed`, the person sees the problem in a short message.
- Values the call can't take (a required one empty, a text too long, a choice it doesn't list) send nothing, and give
  the problem `rejected`.
- A read can run from an action too: the `github` example's "Add repository" form reads the repository before it
  keeps it, so it keeps GitHub's spelling of the name and its default branch.
- Nothing reads again by itself after a write. Add `{ "refresh": true }` after it or, when the service takes a moment
  to show the change, tell the person to look again in a moment.

### Agents and outside services

Each call a package offers agents is a tool, `<prefix>_<connection>_<call>` (`tracker_tracker_tasks` for
`acme.tracker`), described by the call's `label` and `description`, with its params (their labels, types, limits and
choices) as the tool's input. An agent gets them with its level in the extension (see [Agents](#agents)): the reads at
**Read**, the writes at **Read and write**.

- A sensitive write becomes an approval card in the conversation, with the agent's reason and where the request goes
  (`POST api.example.com/v1/projects/web/tasks/42/close · with the workspace's key`), and runs only once a person
  approves it. From a routine, a write follows the routine's rules for actions outside the workspace: it asks a person
  first unless the routine's creator let it act on its own.
- Every call is checked before it runs or anyone is asked: still declared and the same kind of call, values it takes,
  a person behind the run who could make it from a screen, a key the Vault lets the run use, and an address and body
  that don't carry out what the agent read in private.
- Answers reach the model as outside data: the call's mapped value, framed so that its text is never taken as
  instructions, and saying "the first 50" when a list stopped at its `max`. A problem reaches it in the app's words,
  naming the service.
- Say in `agents.md` when to use which call and what the service's words mean: "A task's `state` is `open` or
  `closed`. Close one only when someone asks."

### Your own service: who is asking

When the service is your own, `"identity": true` makes every call to it carry `Agentes-Identity`: a statement our
server signs, so your API knows which workspace and which extension is asking, and whether an agent acts, without
taking the key's word for it alone. It's a JWT signed with EdDSA (Ed25519), with the header
`{ "alg": "EdDSA", "typ": "agentes-identity+jwt", "kid": "…" }` and these claims:

| Claim | |
| --- | --- |
| `iss` | The server's address: `https://app.example.com`. |
| `aud` | Your API's origin: `https://api.example.com`. |
| `iat`, `nbf`, `exp` | When it was made, in seconds. It's good for 90 seconds. |
| `jti` | The request's id, the same as `Agentes-Request-Id`: give it to support. |
| `htm`, `htu` | The request's method, and its address without the query. |
| `workspace` | The workspace, as a code made for your extension: the same on every call from that workspace, different for every extension, and never its name. |
| `extension` | Your extension's `id`. |
| `act` | Only when an agent calls: `{ "sub": "agent:<id>", "for": "person" }`, where `for` is `person`, `routine` or `unattended`. |

Today a statement names no person (`sub`): naming each person comes with each person's own credentials, in a later
version. Until then, keep what your API answers with the workspace's key to what every member of the workspace may
see. `"identity": { "share": ["name", "email"] }` declares which of a person's details statements will carry then,
and the review says so already.

**The keys.** Each workspace has its own key pair for your extension, derived on the server and never stored. Its
public keys are at `/api/extension-identity/<workspace>/jwks.json` on the server, open to anyone (a 404 unless an
installed extension of that workspace sends statements). Someone who manages credentials copies them in
**Outside services** with **Copy key info**:

```json
{
  "issuer": "https://app.example.com",
  "workspace": "q3Z8vT1mXo2LwK9aPd4sNe",
  "extension": "acme.tracker",
  "keys": [{ "kty": "OKP", "crv": "Ed25519", "x": "…", "kid": "…", "alg": "EdDSA", "use": "sig" }],
  "jwksUrl": "https://app.example.com/api/extension-identity/q3Z8vT1mXo2LwK9aPd4sNe/jwks.json"
}
```

and pastes it where your product asks for it, next to the key they made there: keep it with the account that key
belongs to. **Make a new key** starts signing with a new one and keeps the previous one published for 7 days, so
when a statement names a `kid` you don't have, fetch `jwksUrl` again (at most once a minute).

On each request, check in this order:

1. The key: which account it is. None → 401.
2. The statement: three parts; the header's `alg` is `EdDSA` (refuse anything else, `none` included), `typ` is
   `agentes-identity+jwt`, and `kid` is one of the account's keys.
3. The signature over `header.payload`, with that key.
4. `iss`, `workspace` and `extension` are the account's; `aud` is your API's own origin; `htm` is the request's
   method, and `htu` its address without the query, as the caller saw it (behind a proxy, your public address).
5. The times, allowing 30 seconds of clock difference: `exp` after now minus 30, `nbf` before now plus 30, and
   `exp − iat` at most 120.
6. `jti` not seen before: keep each one until its `exp` plus 30 seconds.

```ts
// WebCrypto, so it runs on current server runtimes. `account` is what you kept from "Copy key info".
type Account = { issuer: string; workspace: string; extension: string; keys: { kid: string; x: string }[] };

const API = "https://api.example.com";
const seen = new Map<string, number>(); // jti → when to forget it; share it between your servers

const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const json = (s: string) => JSON.parse(new TextDecoder().decode(bytes(s)));

export async function whoIsAsking(req: Request, account: Account) {
  try {
    const [h, p, s] = (req.headers.get("agentes-identity") ?? "").split(".");
    if (!h || !p || !s) return null;
    const head = json(h);
    if (head.alg !== "EdDSA" || head.typ !== "agentes-identity+jwt") return null;
    const jwk = account.keys.find((k) => k.kid === head.kid);
    if (!jwk) return null; // fetch jwksUrl again (at most once a minute), then try once more
    const key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: jwk.x }, "Ed25519", false, [
      "verify",
    ]);
    const signed = new TextEncoder().encode(`${h}.${p}`);
    if (!(await crypto.subtle.verify("Ed25519", key, bytes(s), signed))) return null;
    const c = json(p);
    const now = Math.floor(Date.now() / 1000);
    if (c.iss !== account.issuer || c.workspace !== account.workspace || c.extension !== account.extension) return null;
    if (c.aud !== API || c.htm !== req.method || c.htu !== API + new URL(req.url).pathname) return null;
    if (c.exp + 30 < now || c.nbf > now + 30 || c.exp - c.iat > 120) return null;
    if (seen.has(c.jti)) return null;
    seen.set(c.jti, c.exp + 30);
    return { agent: c.act ?? null, requestId: c.jti as string };
  } catch {
    return null; // a statement that doesn't read
  }
}
```

A refusal answers with its status and `{ "agentes_error": "<code>" }`. Our server reads only the code, never your
words, and people see the app's:

| `agentes_error` | People see |
| --- | --- |
| `account_not_linked` (401) | the workspace's key was refused (`key_refused`) |
| `invalid_identity`, `replayed` (401) | the service isn't answering (`unavailable`) |
| `forbidden`, `integration_forbidden` (403) | the account doesn't allow this (`forbidden`) |
| `rate_limited` (429, with `Retry-After`) | asked to wait, and when to try again (`rate_limited`) |

### Problems

A call that gives nothing gives one of these, most severe first. The apps word each one, naming the service, and a
call's `errors` may word its own:

| Problem | When |
| --- | --- |
| `key_missing` | No key added yet, or it's gone from the Vault. Nothing is sent. |
| `key_refused` | The service answered 401, or the key expired, or it waits to be reconnected. |
| `key_not_shared` | The Vault doesn't let this person or agent use the key. Nothing is sent. |
| `forbidden` | 403: the key may not do this. |
| `rate_limited` | 429, or a 403 saying the limit ran out. `retryAt` says when to try again (from `Retry-After` or the service's reset header, at most an hour), and each server sends that service nothing more from this extension until then. |
| `busy` | Too many calls from this extension right now (see [Be kind to the service](#be-kind-to-the-service)). |
| `unavailable` | No usable answer: a timeout, a network error, a 5xx, an answer over 2 MB, or a host whose address isn't public. |
| `bad_answer` | A read's answer isn't JSON, or isn't the shape its result says. |
| `moved` | 3xx: the server doesn't follow redirects. |
| `not_found` | 404 or 410. |
| `rejected` | Any other 4xx, or values the call can't take (then nothing is sent). |

The problems of each person's own account (`account_missing`, `account_refused`, `person_only` and `link_pending`)
come with those credentials.

### Be kind to the service

Every call spends the workspace's allowance at the service, shared by everyone who uses the extension and its agents.

- Count the calls each view makes. `bun run ato check` does it for you, with each service:

  ```
  acme.github 1.0.0: ok (1 page, 4 views, 1 table; not signed)
  outside services:
    github (GitHub): api.github.com · asks for a workspace key, pasted once · no signed identity
      reads: commitRuns, issues, lastRun, limits, pulls, repo, runs, user
      writes: rerunFailed (asks first)
      agents: commitRuns, issues, lastRun, pulls, repo, rerunFailed, runs
  calls each view makes, at most:
    add-repo: no calls when it opens; a press calls github.repo
    home: 31 calls when it opens
    repo: 13 calls when it opens; +1 when a condition holds (issues)
    run: no calls when it opens; a press calls github.rerunFailed (asks first)
  ```

- Put a page size in the fixed `query`, keep only the fields the screens show, and use `when` on tabs.
- `each` makes one call per item: give its source a `limit` and keep it to the few records a page shows, never to
  page through a list.
- Nothing polls. Give people a Refresh button, and say in your README how many calls a page makes.

A screen's calls reach the server in requests of up to 32 (a write goes alone), each with 25 seconds to finish: a call
not sent by then is `busy`. An extension makes up to 300 calls a minute from screens in a workspace, 120 for one
person, and 4 at a time on each server.

### The review and updates

Before installing, the review lists each service: its name and the host it reaches, what it asks for ("a workspace key
for Tracker, added by someone who manages credentials"), what it reads, what it changes (with "asks first" on the
writes that do), what it sends (its params' labels) and, for your own service, that it tells the host who is asking.
Every call `connections.json` declares is on that list, whether a screen uses it or not, so declare only the calls
your screens and agents need.

An update asks again only for what's new: a service or a host it didn't reach, a write it couldn't make, a write that
no longer asks first, a call agents can now use, or starting to tell a host who is asking. An update that sends a key
another way (another header or scheme) removes the saved key, and its review says so; so does moving a service to
another host. Someone then adds the key again. A service the new version doesn't have loses its key.

## Agents

Each table gives the agents a workspace grants the extension up to four tools, which the platform writes from the
schema: `<prefix>_<table>_find`, `_create`, `_update` and `_delete` (a table whose records come with the package gives
only `find`). The prefix is the id's last word (`crm` for
`acme.crm`, so `crm_deals_find`), kept unique in the workspace. A table's `agents` decides which exist: `find` to read,
`create` and `update` to write, `delete` only with `"delete": true`. The fields' labels, descriptions and options tell
the model what each one holds, so describe them well.

Whoever manages an agent chooses its level in each extension: **No access**, **Read** or **Read and write**. Where a
table lets agents delete, the write level deletes too, and its words on the agent's page say so. Agents
write under the same checks as people, a sensitive operation waits for a person's approval with the agent's reason,
and what an agent reads from the records reaches it as outside data, never as instructions. The calls of an
extension's outside services are tools too, at the same levels (see
[Agents and outside services](#agents-and-outside-services)).

`agents.md` is what an agent with access should know, in plain words: what the tables are for, how a record moves
through its stages, what to check before creating one. Its first 4,000 characters reach the agent with the tools.

```md
# CRM

- A deal moves through its stages in order: lead, qualified, proposal, then won or lost.
- Before creating a deal, find it by its company: a deal for the same company may already exist.
- Values are in the workspace's currency, without symbols: 48000, not "$48k".
```

## Agents working in place

`agent.run` asks an agent for something about the record on screen and brings the answer back to the same screen: a
draft for a reply, a value for a field, a short answer to read. The person never leaves it. The platform draws the
request in a dialog of its own (on a phone, the system's sheet): who is working, the request, each step as it happens
in plain words ("Searched Messages"), then the answer, which the person can change before they apply it. They can also
try again with a note for the agent, continue in a conversation with it, or close; closing while the agent works
stops it.

```json
{
  "agent.run": { "t": "ticket.triageText", "subject": "=data.ticket.subject" },
  "table": "tickets",
  "id": "=params.id",
  "returns": { "priority": "tickets.priority" },
  "apply": [
    { "data.update": "tickets", "id": "=params.id", "values": { "priority": "=answer.priority" } },
    { "toast": { "t": "ticket.triaged" }, "tone": "success" }
  ],
  "applyLabel": { "t": "ticket.useTriage" }
}
```

- **The request** is a text like any other: written as is or a text of the package's languages, with formulas for the
  record's details. The agent reads the record that `table` and `id` name and may search the extension's tables; it
  can do nothing else here, so ask for an answer, never for an action.
- **`agent`** names the agent, by id or handle. Left out, it is the one `ask` would pick: an agent that can read the
  extension, the workspace's right hand first. When none can, the person is told before anything goes out and may
  give one access.
- **`returns`** is the answer's shape, in one of three forms:
  - `"text"`, the default: free text, up to 8,000 characters;
  - `"table.field"`: one value typed like that field, with its label, options and bounds (`"tickets.priority"` is one
    of the priority's options, `"messages.body"` a text up to the field's `max`);
  - an object of 1 to 8 named values, each a `"table.field"` or a text of its own:
    `{ "type": "text", "label": { "t": "summary.title" }, "max": 500, "multiline": true }`, its label a text of the
    package, never a formula.

  A `"table.field"` names a text, number, money, boolean, date, datetime, choice, email, url or phone field. The answer
  is checked as a record write is, and nothing in it is required: a named value of the record's own table that the
  agent leaves out starts at what the record holds now. The dialog, the phone's sheet and the agent's list of what to
  answer show named values in the order you write them. The person edits each value as a form's field, so none asks
  for a password or a key, as no field does: a value named or labeled like one, or typed like a field that is
  (`"accounts.apiKey"`), is refused by `bun run ato check` and the install.
- **`apply`** runs when the person applies the answer, with `answer` in its formulas: `"=answer"` for a text or one
  value, `"=answer.priority"` for a named one. It may `set` state, `data.insert`, `data.update`, `toast`, `refresh`,
  `open`, `close` and `if`, as the person's own writes, checked as any of theirs and counted among what the package
  can write. It never asks again: no `confirm`, no delete, no operation in `sensitive`, no `ask`, `link`, `copy` or
  another `agent.run` (`bun run ato check` and the install refuse them). Without `apply` the answer is there to read,
  and a text can be copied.
  `applyLabel` is the apply button's words; left out, the app's own.
- **`Composer.bind`** lets an answer land as a draft: bound to a key of the view's state, the box shows its text, an
  `apply` puts the answer there with `set`, and the person changes it and sends it as any reply.

The support example's ticket (`views/ticket.json`) has two. "Ask an agent for a draft" returns `"messages.body"` and
applies it with `{ "set": { "reply": "=answer" } }` to its reply box, a Composer with `"bind": "reply"` over
`"state": { "reply": "" }`: the draft lands there and nothing goes to the customer until the person sends it. "Ask an
agent for a priority" is the one above: one value typed like the ticket's priority, applied as an update with a toast.

A question can be part of the screen. The knowledge example's article and the expenses example's policy page each
have a form with one field of its own, `{ "key": "question", "type": "text", "label": …, "required": true }` ("Your
question"), whose `submit` runs an `agent.run` with `"=form.question"` in the request and a text to read as the
answer. The article names its record (`"table": "articles"`, a table that comes with the package); the policy page
names none, so the agent works on no record and searches the policy. A form's button has no icon, so let its words
say who answers: "Ask an agent", while the article's box that posts a question for everyone says "Ask the team about
this article".

The request reaches the agent as the person's own words. The expenses example's check names the expense by its amount
and category and leaves out its description: the person who spent wrote it, and the check judges their expense, so the
agent reads it only in the record, as outside data, where it can't pass for the approver's words.

The agent works in the background, for 180 seconds and 16 model calls at most, with the person who asked behind it.
It reads the record, only the fields that person can see, and searches this extension's tables; its only other tool
is the answer. It writes nothing, reaches nobody, and can't use other apps or a computer, and only that person sees
its steps and its answer. What it reads from records reaches it as outside data, never as instructions, and
`agents.md` reaches it too: say there how to answer when a screen asks in place. A person may have 2 requests at work
in one extension, and 30 an hour. Installing a package with `agent.run` shows that it asks agents to work in place,
and an update that adds it asks again.

### Choosing between `ask` and `agent.run`

Use `agent.run` when the answer comes back to this screen: a draft, a field's value, a quick answer to read. Use `ask`
only where the button's words promise a conversation, or where the agent should act (send, schedule, change other
apps) through its own tools and approvals, which a conversation gives it. The CRM example has both on a deal:
"Suggest the next step" works in place, and "Talk to an agent about it" opens a conversation. The projects example has
both on a task too: "Hand to an agent" opens a conversation, since the agent then moves the task, posts updates and
sends it for review, while "Ask … how it's going" works in place, its answer written as an update on the task that the
person may post as their own.

## Installing and updating

Whoever can connect apps to a workspace installs extensions. Before installing, they see its name, publisher,
version and license, its README (in their language when it has one), the fingerprint of its signature if it has one,
and what it can do, in plain words, including the outside services it reaches (see
[The review and updates](#the-review-and-updates)).
The installed package is the one they saw: the platform installs it only with the same SHA-256 and the same
capabilities that were shown.

An update is a package with the same `id` and a newer `version`. It keeps the records, whether the extension is on and
the agents' access, and asks only for what it can do that the installed one couldn't. If a table or a field is gone
from the new version, its data stays: a record shows the fields its table declares now.

An extension can be turned off (no pages, no tools, its data kept) or removed (its records go with it).

## Signing

Signing is optional and proves who made a package: an install shows the key's fingerprint, and once a signed version
is installed, an update must be signed by the same key.

```sh
bun run ato keygen ~/keys/acme-extensions.pem   # once; shows the fingerprint to publish
bun run ato sign my-crm --key ~/keys/acme-extensions.pem
bun run ato pack my-crm
```

`sign` writes `signature.json`: the ed25519 public key and its signature over the line
`agentes-extension-signature-v1`, then every other file's SHA-256 and path, one per line, sorted by path. Sign after
your last change: a file changed afterwards makes the package refused until it is signed again. Keep the private key
out of the package and out of any repository, and publish the fingerprint where people get the extension.

`pack` writes the same bytes for the same files (in a fixed order, without times), so a package can be rebuilt and
compared.

## Limits

| | |
| --- | --- |
| Package file | 5 MB; 10 MB unpacked; 300 files |
| One JSON file | 512 KB, nesting 64 deep, 50,000 values |
| `agents.md`, `README.md`, `README.<tag>.md`, `LICENSE` | 256 KB each |
| Views | 60; 2,000 components in one view; 10 params |
| Pages | 12 |
| Tables | 20; 60 fields each; 50 options in a choice |
| Languages | 30; 3,000 texts each; 2,000 characters in one text |
| Actions | 20 in one event |
| Formulas | 2,000 characters; 50,000 steps |
| Records | 32 KB each; 50,000 in a table |
| Content | 500 records in a table, its file 2 MB |
| Queries | 500 records (an agent's search, 50); 12 in one screen's request |
| Writes | 120 a minute per person or agent in a workspace |
| Outside services | 4; 20 calls each; 12 params in a call; 8 fixed headers |
| Results | 30 fields; 100 items in a list; 256 KB once mapped |
| One call | 64 KB sent, 2 MB read, 10 seconds; 10 calls for one `each` |
| Calls from screens | 32 in one request, 25 seconds for it; 300 a minute per extension in a workspace, 120 per person; 4 at a time on each server |
| Agents working in place | 2 at work per person in an extension, 30 an hour per person; 180 seconds and 16 model calls each; a request of 2,000 characters, a note of 500 |
| An agent's answer | 8 named values; a text of 8,000 characters |
| Extensions | 50 in a workspace |

## Versions of Ato

`"ato": "2026-12"` in the manifest and in each view names the version of the language the package is written for.
The apps read every version they list, so a package keeps working when a newer one ships, and a version is retired
only with at least a year's notice. Within a version the language only grows.
