/**
 * Every bound of an extension in one place (ADR 0275 §9): checked when a package is read, again by the server on every
 * write, and by the apps while they draw. A package past one is refused with the limit named, never cut short.
 */
export const LIMITS = {
  /** The `.agentes` file as uploaded or downloaded. */
  packageBytes: 5 * 1024 * 1024,
  /** Every file inflated, together. */
  unpackedBytes: 10 * 1024 * 1024,
  files: 300,
  /** One JSON file (the manifest, a view, the data schema, a language). */
  jsonBytes: 512 * 1024,
  /** One skill's text. */
  skillBytes: 256 * 1024,
  /** How deep a JSON document nests, and how many values it holds. */
  jsonDepth: 64,
  jsonNodes: 50_000,
  views: 60,
  /** Nodes in one view's tree, templates included. */
  viewNodes: 2_000,
  pages: 12,
  tables: 20,
  fieldsPerTable: 60,
  optionsPerChoice: 50,
  locales: 30,
  keysPerLocale: 3_000,
  /** One message of a language file, and one literal text in a view. */
  textChars: 2_000,
  /** One record as stored (its fields as JSON). */
  recordBytes: 32 * 1024,
  /** Records of one table in one workspace. */
  recordsPerTable: 50_000,
  /** Records a content table's package brings (`data/content/<table>.json`, ADR 0275 §12), and that file's size. */
  contentRecords: 500,
  contentBytes: 2 * 1024 * 1024,
  /** Rows one query returns to an app; an agent's search returns fewer (`toolRows`). */
  queryRows: 500,
  toolRows: 50,
  /** A text field's longest value, when its own `max` says nothing. */
  textFieldChars: 2_000,
  textFieldMaxChars: 20_000,
  /** One formula as written, and what one evaluation may spend. */
  formulaChars: 2_000,
  formulaDepth: 48,
  formulaSteps: 50_000,
  formulaTextChars: 20_000,
  /** Records one person or agent may write in a minute, in a workspace, across its extensions. */
  writesPerMinute: 120,
  /** Connections (ADR 0276): outside services, calls each, params a call takes, fields a result keeps. */
  connections: 4,
  callsPerConnection: 20,
  paramsPerCall: 12,
  resultFields: 30,
  resultItems: 100,
  /** One `each` query's calls: one per item of its source, the first ones. */
  eachItems: 10,
  /** What one call may send, read back, and keep once mapped, and how long it may take. */
  callBodyBytes: 64 * 1024,
  callAnswerBytes: 2 * 1024 * 1024,
  callResultBytes: 256 * 1024,
  callTimeoutMs: 10_000,
  /** Calls one install makes in a minute in a workspace, one person's or agent's, and at once per server process. */
  callsPerMinute: 300,
  callsPerMinutePerActor: 120,
  callsAtOnce: 4,
  /** Calls one request from a screen may carry. */
  callBatch: 32,
  /** A connection's non-secret settings, a credential's parts, its placements. */
  settingsPerConnection: 6,
  credentialParts: 3,
  placements: 3,
  /**
   * An agent working in place on a screen (`agent.run`, ADR 0275): the named values an answer may hold, a free
   * text answer, the agent's one line on why, and its words when it can't. The request itself is a text (`textChars`).
   */
  answerKeys: 8,
  answerTextChars: 8_000,
  answerWhyChars: 500,
  answerFailedChars: 300,
  /** What the person writes when they ask again ("What should change?"). */
  agentRunNoteChars: 500,
  /** Screen runs open at once per person and extension; started per person per hour, in a workspace. */
  agentRunsOpen: 2,
  agentRunsPerHour: 30,
  /** How long one may take from the press, and how many model calls it may make. */
  agentRunSeconds: 180,
  agentRunTurns: 16,
} as const;
