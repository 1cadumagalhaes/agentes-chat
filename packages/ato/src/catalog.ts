import type { FieldType } from "./schema";
import { TONES } from "./schema";

/**
 * The components of Ato (ADR 0275 §4), as data: which props each one takes, of what kind, and which events it fires
 * with what in scope. The view check reads it to refuse a wrong view at install, and the resolver reads it to turn a
 * view into what the apps draw, so a component means the same everywhere. The apps draw each one with the design
 * system's own parts (web and phone), never with the package's markup: an extension looks like the product.
 */

/** Icons a package may name; each app maps them to its own drawing. */
export const ATO_ICONS = [
  "plus",
  "check",
  "close",
  "edit",
  "trash",
  "search",
  "filter",
  "calendar",
  "clock",
  "person",
  "people",
  "mail",
  "phone",
  "message",
  "send",
  "reply",
  "link",
  "external",
  "copy",
  "refresh",
  "more",
  "star",
  "flag",
  "chart",
  "table",
  "list",
  "board",
  "inbox",
  "bell",
  "file",
  "note",
  "archive",
  "lock",
  "key",
  "bolt",
  "sparkle",
  "info",
  "help",
  "alert",
  "money",
  "wallet",
  "globe",
  "home",
  "settings",
  "puzzle",
  "play",
] as const;
export type AtoIcon = (typeof ATO_ICONS)[number];

export type Prop =
  /** A text: a literal, a formula or `{ "t": key }`. */
  | { kind: "text"; required?: boolean; item?: boolean; roots?: readonly string[] }
  /** Any value, mostly a formula (`"=data.deals"`). */
  | { kind: "value"; required?: boolean; item?: boolean }
  | { kind: "bool"; item?: boolean }
  | { kind: "number"; item?: boolean }
  | { kind: "enum"; values: readonly string[]; formula?: boolean; item?: boolean; required?: boolean }
  | { kind: "icon"; required?: boolean }
  | { kind: "node"; required?: boolean; only?: readonly string[] }
  | { kind: "nodes"; required?: boolean; only?: readonly string[] }
  /** A literal key: a letter, then letters, digits or `_` (a tab's id). */
  | { kind: "key"; required?: boolean }
  /** The name of a key of the view's `state` the input reads and writes. */
  | { kind: "bind"; required?: boolean }
  /** A table of the package's data. */
  | { kind: "table"; required?: boolean }
  /** A field of the table named by the sibling prop `table`. */
  | { kind: "field"; required?: boolean; types?: readonly FieldType[] }
  /** Field names of the sibling `table`, in order. */
  | { kind: "fields"; required?: boolean }
  /** `"table.field"`. */
  | { kind: "fieldRef"; required?: boolean; types?: readonly FieldType[] }
  /** Literal option ids or values. */
  | { kind: "ids"; required?: boolean }
  /** A list of objects of one shape. */
  | { kind: "list"; of: Shape; max: number; required?: boolean }
  /** One object of a shape. */
  | { kind: "shape"; of: Shape; required?: boolean }
  /** A form's fields (see `view.ts`). */
  | { kind: "formFields"; required?: boolean };

export interface Shape {
  props: Readonly<Record<string, Prop>>;
  events?: Readonly<Record<string, EventSpec>>;
}

export interface EventSpec {
  /** Names in scope in the event's actions besides the view's own (`state`, `data`, `params`, `user`). */
  roots: readonly string[];
  required?: boolean;
}

export interface ComponentSpec extends Shape {
  /** Draws its items one per element: props with `item: true` and the events see `item` and `index`. */
  collection?: boolean;
}

const tone = { kind: "enum", values: TONES, formula: true } as const;
const itemTone = { kind: "enum", values: TONES, formula: true, item: true } as const;
const ACTIONABLE = ["Button", "Menu"] as const;
const itemPress = { press: { roots: ["item", "index"] } } as const;
/** What a video's `progress` and `end` read (ADR 0275 §11): whole seconds, and 0 to 100. */
const MEDIA_ROOTS = ["position", "duration", "percent"] as const;
const mediaProps = {
  source: { kind: "text", required: true },
  title: { kind: "text" },
  start: { kind: "number" },
} as const;
const mediaEvents = { progress: { roots: MEDIA_ROOTS }, end: { roots: MEDIA_ROOTS } } as const;

const statusShape: Shape = {
  props: {
    text: { kind: "text", item: true },
    tone: itemTone,
    field: { kind: "fieldRef", types: ["choice"] },
    value: { kind: "value", item: true },
  },
};

const optionsProps = {
  options: {
    kind: "list",
    max: 50,
    of: { props: { value: { kind: "value", required: true }, label: { kind: "text", required: true } } },
  },
  field: { kind: "fieldRef", types: ["choice"] },
  all: { kind: "text" },
} as const;

export const COMPONENTS: Readonly<Record<string, ComponentSpec>> = {
  // Layout
  Page: {
    props: {
      title: { kind: "text", required: true },
      subtitle: { kind: "text" },
      actions: { kind: "nodes", only: ACTIONABLE },
      children: { kind: "nodes" },
    },
  },
  Section: {
    props: {
      title: { kind: "text" },
      description: { kind: "text" },
      actions: { kind: "nodes", only: ACTIONABLE },
      children: { kind: "nodes" },
    },
  },
  Stack: {
    props: {
      direction: { kind: "enum", values: ["vertical", "horizontal"] },
      gap: { kind: "enum", values: ["none", "small", "medium", "large"] },
      align: { kind: "enum", values: ["start", "center", "end", "stretch"] },
      justify: { kind: "enum", values: ["start", "center", "end", "between"] },
      wrap: { kind: "bool" },
      children: { kind: "nodes" },
    },
  },
  Columns: { props: { children: { kind: "nodes" } } },
  Split: { props: { main: { kind: "node", required: true }, side: { kind: "node", required: true } } },
  Divider: { props: {} },
  Tabs: {
    props: {
      bind: { kind: "bind" },
      tabs: {
        kind: "list",
        max: 8,
        required: true,
        of: {
          props: {
            id: { kind: "key", required: true },
            label: { kind: "text", required: true },
            children: { kind: "nodes" },
          },
        },
      },
    },
  },

  // Content
  Text: {
    props: {
      value: { kind: "text", required: true },
      style: { kind: "enum", values: ["body", "strong", "muted", "caption", "title", "heading", "code"] },
      tone,
      lines: { kind: "number" },
    },
  },
  Field: {
    props: {
      record: { kind: "value", required: true },
      table: { kind: "table", required: true },
      field: { kind: "field", required: true },
    },
  },
  Status: statusShape,
  Person: {
    props: {
      id: { kind: "value", required: true },
      kind: { kind: "enum", values: ["person", "agent"] },
      caption: { kind: "text" },
    },
  },
  Notice: {
    props: { tone, title: { kind: "text" }, text: { kind: "text", required: true } },
  },
  Empty: {
    props: {
      title: { kind: "text", required: true },
      text: { kind: "text" },
      icon: { kind: "icon" },
      action: { kind: "node", only: ["Button"] },
    },
  },
  Stats: {
    props: {
      items: {
        kind: "list",
        max: 6,
        required: true,
        of: {
          props: {
            label: { kind: "text", required: true },
            value: { kind: "text", required: true },
            note: { kind: "text" },
            tone,
          },
        },
      },
    },
  },
  Chart: {
    collection: true,
    props: {
      kind: { kind: "enum", values: ["bars", "line", "rank", "funnel", "share"], required: true },
      items: { kind: "value", required: true },
      label: { kind: "text", item: true, required: true },
      value: { kind: "number", item: true },
      title: { kind: "text" },
      format: { kind: "enum", values: ["number", "money", "percent"] },
      unit: { kind: "text" },
      note: { kind: "text" },
    },
  },
  Detail: {
    props: {
      record: { kind: "value", required: true },
      table: { kind: "table", required: true },
      fields: { kind: "fields", required: true },
    },
  },

  // Media (ADR 0275 §11): a cover until the person presses play
  Video: { props: { ...mediaProps, poster: { kind: "text" } }, events: mediaEvents },
  Embed: { props: mediaProps, events: mediaEvents },

  // Collections
  List: {
    collection: true,
    props: {
      items: { kind: "value", required: true },
      title: { kind: "text", item: true, required: true },
      subtitle: { kind: "text", item: true },
      meta: { kind: "text", item: true },
      leading: {
        kind: "shape",
        of: {
          props: {
            person: { kind: "value", item: true },
            agent: { kind: "value", item: true },
            icon: { kind: "icon" },
          },
        },
      },
      status: { kind: "shape", of: statusShape },
      empty: { kind: "node" },
    },
    events: itemPress,
  },
  Table: {
    collection: true,
    props: {
      items: { kind: "value", required: true },
      table: { kind: "table" },
      columns: {
        kind: "list",
        max: 12,
        required: true,
        of: {
          props: {
            field: { kind: "field" },
            label: { kind: "text" },
            value: { kind: "text", item: true },
            align: { kind: "enum", values: ["start", "end"] },
          },
        },
      },
      empty: { kind: "node" },
    },
    events: itemPress,
  },
  Kanban: {
    collection: true,
    props: {
      items: { kind: "value", required: true },
      table: { kind: "table", required: true },
      group: { kind: "field", required: true, types: ["choice"] },
      columns: { kind: "ids" },
      card: {
        kind: "shape",
        required: true,
        of: {
          props: {
            title: { kind: "text", item: true, required: true },
            subtitle: { kind: "text", item: true },
            meta: { kind: "text", item: true },
            person: { kind: "value", item: true },
            /** An agent's id instead of a person's: the card shows the agent's face (as a List row's `agent`). */
            agent: { kind: "value", item: true },
          },
        },
      },
      /** Under each column's name; `column` is { id, label, items, count }. */
      total: { kind: "text", roots: ["column"] },
      empty: { kind: "node" },
    },
    events: { press: { roots: ["item", "index"] }, move: { roots: ["item", "to"] } },
  },
  Thread: {
    collection: true,
    props: {
      items: { kind: "value", required: true },
      text: { kind: "text", item: true, required: true },
      author: { kind: "value", item: true },
      authorKind: { kind: "enum", values: ["person", "agent", "contact"], formula: true, item: true },
      /** Only the label: the face is always the author's (`author`, `authorKind`). */
      name: { kind: "text", item: true },
      /** A word after the name, muted ("Ana Souza · Call"). */
      tag: { kind: "text", item: true },
      time: { kind: "value", item: true },
      mine: { kind: "bool", item: true },
      empty: { kind: "node" },
    },
  },

  // Inputs
  Button: {
    props: {
      label: { kind: "text", required: true },
      icon: { kind: "icon" },
      variant: { kind: "enum", values: ["primary", "secondary", "ghost", "danger"] },
      disabled: { kind: "bool" },
    },
    events: { press: { roots: [], required: true } },
  },
  Menu: {
    props: {
      label: { kind: "text" },
      icon: { kind: "icon" },
      items: {
        kind: "list",
        max: 20,
        required: true,
        of: {
          props: {
            label: { kind: "text", required: true },
            icon: { kind: "icon" },
            tone: { kind: "enum", values: ["neutral", "danger"] },
            visible: { kind: "bool" },
          },
          events: { press: { roots: [], required: true } },
        },
      },
    },
  },
  SearchField: { props: { bind: { kind: "bind", required: true }, placeholder: { kind: "text" } } },
  Segmented: {
    props: { bind: { kind: "bind", required: true }, ...optionsProps },
    events: { change: { roots: ["value"] } },
  },
  Select: {
    props: {
      bind: { kind: "bind", required: true },
      label: { kind: "text" },
      placeholder: { kind: "text" },
      ...optionsProps,
    },
    events: { change: { roots: ["value"] } },
  },
  Toggle: {
    props: { bind: { kind: "bind", required: true }, label: { kind: "text", required: true } },
    events: { change: { roots: ["value"] } },
  },
  Form: {
    props: {
      table: { kind: "table" },
      record: { kind: "value" },
      fields: { kind: "formFields", required: true },
      submit: { kind: "text" },
      /** The submit button's tone: `danger` for a step that takes something away ("Reject"). */
      submitTone: { kind: "enum", values: ["primary", "danger"] },
    },
    events: { submit: { roots: ["form"], required: true } },
  },
  Composer: {
    props: {
      placeholder: { kind: "text" },
      submit: { kind: "text" },
      /** A state key the box shows and types into, so an action can put a draft in it (ADR 0275). */
      bind: { kind: "bind" },
    },
    events: { submit: { roots: ["value"], required: true } },
  },
};

export const COMPONENT_NAMES: readonly string[] = Object.keys(COMPONENTS);

/** Props every node takes besides its own. */
export const COMMON_PROPS = ["type", "visible", "on"] as const;

/** Field types a form can ask for in a field of its own (not from a table). */
export const FORM_LOCAL_TYPES: readonly FieldType[] = [
  "text",
  "number",
  "money",
  "boolean",
  "date",
  "datetime",
  "choice",
  "person",
  "agent",
  "email",
  "url",
  "phone",
];
