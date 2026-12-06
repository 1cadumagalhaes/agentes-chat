/**
 * A person's request from an extension's screen (ADR 0275), as its trigger message carries it (`meta.screenRun`): the
 * ledger row's id, the install, the record it is about, the answer's shape and, on a try again, the answer it redoes
 * with what the person wants changed. Only the server writes it (`startExtensionAgentRun`), on a message whose run it
 * starts in the background; it is read strictly, so a message that merely looks like one never makes a run a screen's.
 * A leaf module: the run's authority, its policy and its context read it without loading the extension's engine.
 */

/** The record a request is about. */
export interface ScreenRunRecord {
  table: string;
  id: string;
}

/** What the trigger carries (`meta.screenRun`). */
export interface ScreenRunMeta {
  /** The ledger row (`extension_agent_runs.id`). */
  id: string;
  extensionId: string;
  record: ScreenRunRecord | null;
  /**
   * The answer's shape as the screen asked it, checked against the package when the request started: named values in
   * the order the screen wrote them (stored as pairs, `storedReturns`).
   */
  returns: unknown;
  /** A try again: the earlier row of the same person and install, and what they want changed. */
  previous?: { id: string; note: string | null };
}

/** What the run's authority keeps of it: the ledger row and the install whose finds the run may read. */
export interface ScreenRunRef {
  id: string;
  extensionId: string;
}

/** The one tool a screen's run speaks with (`answer-tool.ts`). */
export const SCREEN_ANSWER_TOOL = "answer_screen";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A table's name as a package's schema allows it (`@agenteschat/ato`). */
const TABLE = /^[a-z][a-z0-9-]{0,39}$/;
/** A content table's record id: its key in the package (`CONTENT_ID` in `@agenteschat/ato`, kept here as a leaf). */
const CONTENT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** At most this many characters of a try again's note (`LIMITS.agentRunNoteChars`, checked when it starts). */
const NOTE_CHARS = 500;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * `returns` as a jsonb column keeps it (the trigger's meta, the ledger's row). jsonb sorts an object's keys, by length
 * and then bytes, while the dialog, the agent's list of what to answer and the conversation it goes on in show named
 * values in the order the screen wrote them: so named values are stored as [name, value] pairs, in that order.
 * `"text"` and `"table.field"` are stored as they are.
 */
export function storedReturns(returns: unknown): unknown {
  return isObject(returns) ? Object.entries(returns) : returns;
}

/**
 * A stored `returns` as the screen wrote it (`storedReturns`): its pairs become named values in their order. Anything
 * else comes back as it is: a string, an object stored before pairs, or something `answerShape` refuses (an entry
 * that isn't a [name, value] pair, a name twice).
 */
export function writtenReturns(stored: unknown): unknown {
  if (!Array.isArray(stored)) return stored;
  const names = new Set<string>();
  for (const pair of stored) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || names.has(pair[0])) return stored;
    names.add(pair[0]);
  }
  // `Object.fromEntries` defines own properties: a name like `__proto__` never sets the prototype.
  return Object.fromEntries(stored as [string, unknown][]);
}

/** The record: a stored one's id is a UUID, a content table's its key (which table it is the start checked). */
function recordOf(raw: unknown): ScreenRunRecord | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (!isObject(raw) || typeof raw.table !== "string" || typeof raw.id !== "string") return undefined;
  const id = UUID.test(raw.id) || CONTENT_ID.test(raw.id);
  return TABLE.test(raw.table) && id ? { table: raw.table, id: raw.id } : undefined;
}

function previousOf(raw: unknown): ScreenRunMeta["previous"] | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (!isObject(raw) || typeof raw.id !== "string" || !UUID.test(raw.id)) return undefined;
  if (raw.note !== undefined && raw.note !== null && (typeof raw.note !== "string" || raw.note.length > NOTE_CHARS)) {
    return undefined;
  }
  return { id: raw.id, note: typeof raw.note === "string" && raw.note ? raw.note : null };
}

/** The screen request a message's `meta` carries, or null when it carries none, or one not as the server writes it. */
export function screenRunOf(meta: unknown): ScreenRunMeta | null {
  if (!isObject(meta) || meta.background !== true || !isObject(meta.screenRun)) return null;
  const s = meta.screenRun;
  if (typeof s.id !== "string" || !UUID.test(s.id)) return null;
  if (typeof s.extensionId !== "string" || !UUID.test(s.extensionId)) return null;
  if (s.returns === undefined || s.returns === null) return null;
  const record = recordOf(s.record);
  const previous = previousOf(s.previous);
  if (record === undefined || previous === undefined) return null;
  const returns = writtenReturns(s.returns);
  return { id: s.id, extensionId: s.extensionId, record, returns, ...(previous ? { previous } : {}) };
}
