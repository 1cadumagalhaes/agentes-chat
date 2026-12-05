import { type IssueList, pathOf } from "./issues";
import { LIMITS } from "./limits";
import { checkText, type DataSchema, safeUrl } from "./schema";
import { type AtoText, isMessage } from "./text";
import { isSupportedVersion } from "./version";

/**
 * Outside services (ADR 0276): `connections.json` declares the hosts a package reaches through our server, and every
 * call it may make there: the method, a path template, fixed query entries, typed params, whose credential it uses,
 * and for a read how the JSON answer maps to a flat record or a list of them. A package never sends a free address,
 * header or body, and never sees a raw answer. Everything here is pure: the server imports it to build each request
 * and to read each answer, the apps to check a call before asking for it.
 */

/** What a call may do (ADR 0276 §1): GET reads, the rest writes. */
export const CALL_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type CallMethod = (typeof CALL_METHODS)[number];

/** Person details a statement may carry besides the pseudonym, only when declared and shown in the review. */
export const IDENTITY_SHARES = ["name", "email"] as const;
export type IdentityShare = (typeof IDENTITY_SHARES)[number];

/** Whose credential a call uses (ADR 0276 §3). */
export const CREDENTIAL_USES = ["workspace", "person", "either"] as const;
export type CredentialUse = (typeof CREDENTIAL_USES)[number];

/** How a credential is obtained. `link` and `statement` are each person's only and hold no secret. */
export type CredentialGet = "paste" | "oauth" | "link" | "statement";
const WORKSPACE_GETS: readonly CredentialGet[] = ["paste", "oauth"];
const PERSON_GETS: readonly CredentialGet[] = ["paste", "oauth", "link", "statement"];

/** A literal with `{part}` references (and `{settings.x}`), parsed. */
export type Template = (string | { part: string } | { setting: string })[];

export type Placement =
  | { header: string; scheme: string | null; value: Template }
  | { basic: { user: Template; password: Template } }
  | { query: string; value: Template };

export interface OAuthSpec {
  authorize: string;
  token: string;
  revoke: string | null;
  scopes: string[];
  scopeSeparator: " " | ",";
  issuer: string | null;
  /** A public client id the package ships (PKCE, no secret), or null: the workspace enters its own client. */
  clientId: string | null;
  clientAuth: "form" | "basic";
  params: Record<string, string>;
}

export interface CredentialSpec {
  get: CredentialGet;
  /** `paste` only: 1 to 3 named parts. */
  parts: Record<string, { label: AtoText; secret: boolean; help: AtoText | null }>;
  /** `paste` and `oauth`: where it goes on each call. Empty for `link` and `statement`. */
  send: Placement[];
  oauth: OAuthSpec | null;
  help: AtoText | null;
  url: string | null;
  check: { call: string; account: string | null } | null;
  expiry: { header: string } | null;
}

/** Where a connection's host comes from (ADR 0276 §2). */
export type HostSpec =
  | string
  | { from: "settings"; setting: string; under: string | null }
  | { from: "token"; field: string; under: string };

export interface SettingSpec {
  label: AtoText;
  type: "text" | "number" | "choice" | "host" | "subdomain";
  required: boolean;
  max: number | null;
  min: number | null;
  integer: boolean;
  choices: string[] | null;
  placeholder: string | null;
  help: AtoText | null;
}

/** A service owner's link endpoints: paths on the connection's host, and the page people link on. */
export interface LinkSpec {
  path: string;
  unlink: string | null;
  personPage: string | null;
  personConfirm: string | null;
}

export interface ParamSpec {
  type: "text" | "number" | "boolean";
  /** Where it goes: a `{name}` of the path, the query string, or the JSON body (writes only). */
  in: "path" | "query" | "body";
  /** Path params always; others when the package says so. */
  required: boolean;
  label: AtoText | null;
  /** Text: longest value (default 100, at most 500). Number: highest value. */
  max: number | null;
  /** Number only. */
  min: number | null;
  integer: boolean;
  /** Text only: the only values allowed. */
  choices: string[] | null;
}

/** One field of a mapped answer: where it is in the JSON and what it must be. */
export interface FieldMap {
  path: string[];
  type: "text" | "number" | "boolean" | "date" | "url" | "present" | "texts";
  /** `texts` only: where the text is inside each element (`["login"]`); empty for an array of texts. */
  item: string[];
  /** `text` only: characters kept (default 500, at most 4000). */
  max: number;
}

/** How a JSON answer becomes what screens and agents see: one flat record, or a list of them. */
export type ResultSpec =
  | { kind: "record"; at: string[]; fields: Record<string, FieldMap> }
  | { kind: "list"; at: string[]; key: string; max: number; fields: Record<string, FieldMap> };

/** A segment of a call's path: a literal, a param, or a setting, each a whole segment. */
export type PathSegment = string | { param: string } | { setting: string };

export interface CallSpec {
  label: AtoText;
  /** For agents: what the call answers. */
  description: AtoText | null;
  method: CallMethod;
  path: PathSegment[];
  /** Fixed query entries, sent as written (`{settings.x}` filled). */
  query: Record<string, string>;
  params: Record<string, ParamSpec>;
  /** Required for GET; optional for writes (an answer without one is only its status). */
  result: ResultSpec | null;
  /** Writes only; true unless the package says false. Always false for GET. */
  sensitive: boolean;
  /** Offered to agents as a tool; true unless the package says false. */
  agents: boolean;
  /** Whose credential it uses; default `person` when the connection declares one, else `workspace`. */
  credential: CredentialUse;
  /** The package's own words for a problem of this call. */
  errors: Partial<Record<ProblemCode, AtoText>>;
}

export interface ConnectionSpec {
  label: AtoText;
  host: HostSpec;
  /** Fixed, non-secret headers for this host (`Accept`, an API version), names as written. */
  headers: Record<string, string>;
  /** The author's own service: calls carry the signed statement. Null for any other host. */
  identity: { share: IdentityShare[] } | null;
  credentials: { workspace: CredentialSpec | null; person: CredentialSpec | null };
  settings: Record<string, SettingSpec>;
  link: LinkSpec | null;
  calls: Record<string, CallSpec>;
}

/** `connections.json`, read and checked; `{}` when the package has none. */
export type Connections = Record<string, ConnectionSpec>;

/** Why a call gave no value (ADR 0276 §5), most severe first. The apps word each one; a package may word its own. */
export const PROBLEM_CODES = [
  "key_missing",
  "key_refused",
  "key_not_shared",
  "account_missing",
  "account_refused",
  "person_only",
  "link_pending",
  "forbidden",
  "rate_limited",
  "busy",
  "unavailable",
  "bad_answer",
  "moved",
  "not_found",
  "rejected",
] as const;
export type ProblemCode = (typeof PROBLEM_CODES)[number];

/**
 * The credential kinds this version builds (ADR 0276 §15): a workspace key pasted once, sent in a header, to a host
 * the package names. The format is complete, so packages don't change later; until a kind is built the checker refuses
 * it with `ato.not_supported`. Each later step widens this one constant.
 */
export const SUPPORTED_CREDENTIALS: {
  workspace: readonly CredentialGet[];
  person: readonly CredentialGet[];
  placements: readonly ("header" | "basic" | "query")[];
  hosts: readonly ("fixed" | "settings" | "token")[];
  parts: number;
  settings: boolean;
  link: boolean;
} = {
  workspace: ["paste"],
  person: [],
  placements: ["header"],
  hosts: ["fixed"],
  parts: 1,
  settings: false,
  link: false,
};

const LATER = "this kind of credential comes in a later version";

export interface CallProblem {
  code: ProblemCode;
  /** The service's status, when it answered. */
  status: number | null;
  /** When to try again (ISO), for `rate_limited` and `busy`. */
  retryAt: string | null;
}

/** A mapped answer: a flat record, a list of them (each with `id`), or null for a write with no `result`. */
export type CallValue = Record<string, unknown> | Record<string, unknown>[] | null;

/** One call as a screen asks for it. */
export interface CallInput {
  connection: string;
  call: string;
  params: Record<string, string | number | boolean>;
  /** A person confirmed this sensitive write in the app's dialog. */
  confirmed?: true;
}

export type CallOutcome = { ok: true; value: CallValue } | { ok: false; problem: CallProblem };

/** What the install review and the consent diff read (`Capabilities.connections`), sorted by name. */
export interface ConnectionCapability {
  name: string;
  /** The fixed host, `*.<under>` for a workspace-set subdomain, or `""` (set by the workspace or the sign-in). */
  host: string;
  credentials: { workspace: CredentialGet | null; person: CredentialGet | null };
  /**
   * How each owner's credential is sent (`sendTagOf`): an update that changes one removes the saved credentials, so
   * the review asks again. Not in the spec's first shape: the change code needs it in what is stored.
   */
  sendTags: { workspace: string | null; person: string | null };
  /** A placement sends a secret in the query string. */
  queryKey: boolean;
  /** A `basic` placement with a secret password part. */
  password: boolean;
  identity: boolean;
  shares: IdentityShare[];
  /** A service owner's link, and the host people link on. */
  link: { personPage: string | null } | null;
  /** Call names, sorted. */
  reads: string[];
  writes: string[];
  /** Writes that ask first. */
  sensitive: string[];
  /** Calls agents may use. */
  agents: string[];
}

// ── Hosts ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Names that only resolve inside a network; equal to the server's (`net-guard.ts`), a test keeps them so. */
export const LOCAL_SUFFIXES: readonly string[] = [
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".home.arpa",
  ".test",
  ".example",
  ".invalid",
  ".corp",
  ".intranet",
];

const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** Why `raw` can't be a connection's host, or null when it can. */
export function hostProblem(raw: unknown): string | null {
  if (raw === "localhost") return "not a local name";
  if (typeof raw !== "string" || raw.length < 4 || raw.length > 253) return "a name like api.example.com";
  if (raw.endsWith(".")) return "no dot at the end";
  if (/[A-Z]/.test(raw)) return "lowercase";
  if (raw.includes(":")) return raw.includes("[") ? "a name like api.example.com, not an address" : "no port";
  if (!/^[a-z0-9.-]+$/.test(raw)) return "a name like api.example.com: letters, digits, dots and hyphens";
  const labels = raw.split(".");
  if (labels.length < 2 || labels.some((l) => !HOST_LABEL.test(l))) return "a name like api.example.com";
  if (/^\d+$/.test(labels[labels.length - 1] as string)) return "a name like api.example.com, not an address";
  if (LOCAL_SUFFIXES.some((s) => raw.endsWith(s))) return "not a local name";
  return null;
}

/** `raw` as a connection's host, or null: a public DNS name by its shape alone (the server checks its addresses). */
export function connectionHost(raw: unknown): string | null {
  return hostProblem(raw) === null ? (raw as string) : null;
}

// ── Headers ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Request headers a package may never set (lowercase). Our server sets some of them itself. */
export const REFUSED_HEADERS: readonly string[] = [
  "host",
  "cookie",
  "cookie2",
  "authorization",
  "proxy-authorization",
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-length",
  "content-type",
  "expect",
  "forwarded",
  "via",
  "origin",
  "referer",
  "user-agent",
  "accept-encoding",
  "x-real-ip",
  "true-client-ip",
  "x-client-ip",
  "x-cluster-client-ip",
  "max-forwards",
  // Many frameworks run a GET carrying one of these as the method it names: a read would write.
  "x-http-method-override",
  "x-http-method",
  "x-method-override",
];
export const REFUSED_HEADER_PREFIXES: readonly string[] = ["proxy-", "x-forwarded-", "sec-", "cf-", "agentes-"];

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/;

/** A token name, not refused, not under a refused prefix (case-insensitive). */
export function headerAllowed(name: string): boolean {
  if (!TOKEN.test(name)) return false;
  const lower = name.toLowerCase();
  return !REFUSED_HEADERS.includes(lower) && !REFUSED_HEADER_PREFIXES.some((p) => lower.startsWith(p));
}

const HEADER_VALUE = /^[\x20-\x7E]{1,256}$/;

// ── Paths ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const LITERAL_SEGMENT = /^[A-Za-z0-9._~!$&'()*+,;=:@-]+$/;
const PARAM_SEGMENT = /^\{([a-z][A-Za-z0-9_]{0,31})\}$/;
const SETTING_SEGMENT = /^\{settings\.([a-z][a-zA-Z0-9]{0,23})\}$/;
const MAX_SEGMENTS = 12;

/**
 * `/repos/{owner}/{repo}/pulls` → its segments, or null. A param or a setting fills a whole segment (`v{n}` is
 * refused), and the template can't hold `%`, `?`, `#`, `\`, `//`, `.` or `..` segments, or end with `/`: so a value,
 * encoded when filled, never reaches another endpoint.
 */
export function pathTemplate(raw: unknown): PathSegment[] | null {
  if (typeof raw !== "string" || raw.length < 1 || raw.length > 300 || !raw.startsWith("/")) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
  if (/[?#\\%\s\x00-\x1f\x7f]/.test(raw) || raw.includes("//")) return null;
  if (raw === "/") return [];
  if (raw.endsWith("/")) return null;
  const parts = raw.slice(1).split("/");
  if (parts.length > MAX_SEGMENTS) return null;
  const out: PathSegment[] = [];
  for (const part of parts) {
    const setting = SETTING_SEGMENT.exec(part);
    const param = PARAM_SEGMENT.exec(part);
    if (setting) out.push({ setting: setting[1] as string });
    else if (param) out.push({ param: param[1] as string });
    else if (LITERAL_SEGMENT.test(part) && part !== "." && part !== "..") out.push(part);
    else return null;
  }
  return out;
}

// ── Templates ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A placement's value: printable ASCII with `{part}` and `{settings.x}` references, or null. */
export function parseTemplate(raw: unknown): Template | null {
  if (typeof raw !== "string" || raw.length < 1 || raw.length > 200 || !/^[\x20-\x7E]+$/.test(raw)) return null;
  const out: Template = [];
  let rest = raw;
  while (rest) {
    const open = rest.indexOf("{");
    if (open < 0) {
      out.push(rest);
      break;
    }
    if (open > 0) out.push(rest.slice(0, open));
    const close = rest.indexOf("}", open);
    if (close < 0) return null;
    const ref = rest.slice(open + 1, close);
    const setting = /^settings\.([a-z][a-zA-Z0-9]{0,23})$/.exec(ref);
    if (setting) out.push({ setting: setting[1] as string });
    else if (/^[a-z][a-zA-Z0-9_]{0,23}$/.test(ref)) out.push({ part: ref });
    else return null;
    rest = rest.slice(close + 1);
  }
  if (out.some((p) => typeof p === "string" && p.includes("}"))) return null;
  return out;
}

/** A template filled with a credential's parts and the connection's settings, or null when one is missing. */
export function fillTemplate(
  template: Template,
  parts: Readonly<Record<string, string>>,
  settings: Readonly<Record<string, string | number>> = {},
): string | null {
  let out = "";
  for (const p of template) {
    if (typeof p === "string") out += p;
    else if ("part" in p) {
      const v = Object.hasOwn(parts, p.part) ? parts[p.part] : undefined;
      if (v === undefined) return null;
      out += v;
    } else {
      const v = Object.hasOwn(settings, p.setting) ? settings[p.setting] : undefined;
      if (v === undefined || v === "") return null;
      out += String(v);
    }
  }
  return out;
}

const templateRefs = (t: Template) => ({
  parts: t.flatMap((p) => (typeof p === "object" && "part" in p ? [p.part] : [])),
  settings: t.flatMap((p) => (typeof p === "object" && "setting" in p ? [p.setting] : [])),
});

// ── Result paths ──────────────────────────────────────────────────────────────────────────────────────────────────

const PATH_KEY = /^[A-Za-z0-9_$@-]{1,64}$/;
const MAX_PATH_PARTS = 8;

/** `user.login` → `["user", "login"]`; `""` → `[]` (the root, only where `root` allows it), else null. */
export function resultPath(raw: unknown, root = false): string[] | null {
  if (typeof raw !== "string") return null;
  if (raw === "") return root ? [] : null;
  const parts = raw.split(".");
  if (parts.length > MAX_PATH_PARTS || parts.some((p) => !PATH_KEY.test(p))) return null;
  return parts;
}

// ── Reading connections.json ──────────────────────────────────────────────────────────────────────────────────────

export const CONNECTIONS_FILE = "connections.json";
const FILE = CONNECTIONS_FILE;

const CONNECTION_NAME = /^[a-z][a-z0-9]{0,15}$/;
const CALL_NAME = /^[a-z][A-Za-z0-9]{0,23}$/;
const PARAM_NAME = /^[a-z][A-Za-z0-9_]{0,31}$/;
const PART_NAME = /^[a-z][a-zA-Z0-9]{0,23}$/;
const SETTING_NAME = /^[a-z][a-zA-Z0-9]{0,23}$/;
const FIELD_NAME = /^[a-z][A-Za-z0-9]{0,31}$/;
const QUERY_KEY = /^[A-Za-z0-9_.[\]-]{1,64}$/;
const QUERY_VALUE = /^[\x20-\x7E]{0,200}$/;
const SCHEME = /^[A-Za-z][A-Za-z0-9._-]{0,31}$/;
const SCOPE = /^[\x21\x23-\x5B\x5D-\x7E]{1,200}$/;
const OAUTH_RESERVED = [
  "client_id",
  "redirect_uri",
  "response_type",
  "state",
  "scope",
  "code_challenge",
  "code_challenge_method",
  "nonce",
];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

class Reader {
  constructor(readonly issues: IssueList) {}

  add(path: string, code: string, message: string) {
    this.issues.add(FILE, path, code, message);
  }

  keys(o: Record<string, unknown>, path: string, allowed: readonly string[], what: string) {
    for (const k of Object.keys(o)) {
      if (!allowed.includes(k)) this.add(pathOf(path, k), "ato.unknown_key", `unknown key "${k}" (${what})`);
    }
  }

  /** A text (`"…"` or `{ "t": key }`), at most `max` characters when written as is. */
  text(v: unknown, path: string, required: boolean, max: number): AtoText | null {
    if (v === undefined || v === null) {
      if (required) this.add(path, "ato.required", "a text is required here");
      return null;
    }
    if (!checkText(v, this.issues, FILE, path, required)) return null;
    if (typeof v === "string" && v.length > max) this.add(path, "ato.too_long", `at most ${max} characters`);
    return v as AtoText;
  }

  bool(v: unknown, path: string, fallback: boolean): boolean {
    if (v === undefined) return fallback;
    if (typeof v !== "boolean") {
      this.add(path, "ato.bad_value", "true or false");
      return fallback;
    }
    return v;
  }

  /** An https address whose host passes `connectionHost`, with no query or fragment. */
  endpoint(v: unknown, path: string): string | null {
    const url = typeof v === "string" ? safeUrl(v) : null;
    const u = url ? new URL(url) : null;
    if (u?.protocol !== "https:" || u.port || u.search || u.hash || !connectionHost(u.hostname)) {
      this.add(path, "ato.bad_url", "an https address on a public name, with no port, query or fragment");
      return null;
    }
    return typeof v === "string" ? v : null;
  }
}

/** `connections.json` as checked: every issue is added, and the connections that could be read come back. */
export function parseConnections(raw: unknown, issues: IssueList): Connections {
  const r = new Reader(issues);
  if (raw === undefined) return {};
  if (!isObject(raw)) {
    r.add("", "ato.bad_value", 'connections.json is { "ato", "connections" }');
    return {};
  }
  r.keys(raw, "", ["ato", "connections"], "connections.json takes ato and connections");
  if (!isSupportedVersion(raw.ato)) r.add("ato", "ato.version", "ato names a version this platform reads");
  if (!isObject(raw.connections)) {
    r.add("connections", "ato.required", "connections is an object of name → connection");
    return {};
  }
  const names = Object.keys(raw.connections);
  if (names.length > LIMITS.connections) {
    r.add("connections", "ato.too_many", `at most ${LIMITS.connections} outside services`);
  }
  const out: Connections = {};
  const hosts = new Map<string, string>();
  for (const name of names.slice(0, LIMITS.connections)) {
    const path = pathOf("connections", name);
    if (!CONNECTION_NAME.test(name)) {
      r.add(path, "ato.bad_name", "a connection's name is lowercase letters and digits, up to 16: github");
      continue;
    }
    const spec = parseConnection(r, path, raw.connections[name]);
    if (!spec) continue;
    if (typeof spec.host === "string") {
      const other = hosts.get(spec.host);
      if (other) r.add(pathOf(path, "host"), "ato.duplicate", `one connection per host: "${other}" has it`);
      else hosts.set(spec.host, name);
    }
    out[name] = spec;
  }
  return out;
}

function parseConnection(r: Reader, path: string, raw: unknown): ConnectionSpec | null {
  if (!isObject(raw)) {
    r.add(path, "ato.bad_value", "a connection is { label, host, calls, … }");
    return null;
  }
  r.keys(
    raw,
    path,
    ["label", "host", "headers", "credentials", "identity", "settings", "link", "calls"],
    "a connection takes label, host, headers, credentials, identity, settings, link and calls",
  );
  const label = r.text(raw.label, pathOf(path, "label"), true, 60) ?? "";
  const settings = parseSettings(r, pathOf(path, "settings"), raw.settings);
  const host = parseHost(r, pathOf(path, "host"), raw.host, settings);

  // identity
  let identity: ConnectionSpec["identity"] = null;
  const ip = pathOf(path, "identity");
  if (raw.identity === true) identity = { share: [] };
  else if (isObject(raw.identity)) {
    r.keys(raw.identity, ip, ["share"], "identity takes share");
    const share = raw.identity.share ?? [];
    if (
      !Array.isArray(share) ||
      share.some((s) => !(IDENTITY_SHARES as readonly unknown[]).includes(s)) ||
      new Set(share).size !== share.length
    ) {
      r.add(pathOf(ip, "share"), "ato.bad_value", 'share lists "name" and "email", each once');
      identity = { share: [] };
    } else identity = { share: share as IdentityShare[] };
  } else if (raw.identity !== undefined && raw.identity !== false) {
    r.add(ip, "ato.bad_value", 'identity is true, false or { "share": ["name", "email"] }');
  }

  // calls (read before the credentials: a credential's check names one)
  const calls: Record<string, CallSpec> = {};
  const cp = pathOf(path, "calls");
  const credentialsRaw = isObject(raw.credentials) ? raw.credentials : {};
  const declares = {
    workspace: credentialsRaw.workspace !== undefined,
    person: credentialsRaw.person !== undefined,
  };
  if (!isObject(raw.calls) || Object.keys(raw.calls).length === 0) {
    r.add(cp, "ato.required", "a connection declares its calls: at least one");
  } else {
    const callNames = Object.keys(raw.calls);
    if (callNames.length > LIMITS.callsPerConnection) {
      r.add(cp, "ato.too_many", `at most ${LIMITS.callsPerConnection} calls per connection`);
    }
    for (const name of callNames.slice(0, LIMITS.callsPerConnection)) {
      const p = pathOf(cp, name);
      if (!CALL_NAME.test(name)) {
        r.add(p, "ato.bad_name", "a call's name is a letter then letters and digits, up to 24: pulls");
        continue;
      }
      const call = parseCall(r, p, raw.calls[name], settings, declares);
      if (call) calls[name] = call;
    }
  }

  // credentials
  const credentials: ConnectionSpec["credentials"] = { workspace: null, person: null };
  const crp = pathOf(path, "credentials");
  if (raw.credentials !== undefined) {
    if (!isObject(raw.credentials)) r.add(crp, "ato.bad_value", "credentials is { workspace?, person? }");
    else {
      r.keys(raw.credentials, crp, ["workspace", "person"], "credentials takes workspace and person");
      for (const owner of ["workspace", "person"] as const) {
        if (raw.credentials[owner] === undefined) continue;
        credentials[owner] = parseCredential(
          r,
          pathOf(crp, owner),
          owner,
          raw.credentials[owner],
          calls,
          settings,
          identity,
        );
      }
    }
  }

  // headers
  const headers: Record<string, string> = {};
  const hp = pathOf(path, "headers");
  if (raw.headers !== undefined) {
    if (!isObject(raw.headers)) r.add(hp, "ato.bad_header", "headers is an object of name → value");
    else {
      const entries = Object.entries(raw.headers);
      if (entries.length > 8) r.add(hp, "ato.bad_header", "at most 8 fixed headers");
      const placed = placementHeaders(credentials);
      for (const [name, value] of entries.slice(0, 8)) {
        const p = pathOf(hp, name);
        if (!headerAllowed(name)) {
          r.add(
            p,
            "ato.bad_header",
            `a package can't set "${name}": our server sets it, or it would change where a request goes`,
          );
        } else if (placed.has(name.toLowerCase())) {
          r.add(p, "ato.bad_header", "a credential's header can't also be a fixed one");
        } else if (typeof value !== "string" || !HEADER_VALUE.test(value)) {
          r.add(p, "ato.bad_header", "a header's value is printable text on one line, up to 256 characters");
        } else headers[name] = value;
      }
    }
  }

  // link
  let link: LinkSpec | null = null;
  const lp = pathOf(path, "link");
  if (raw.link !== undefined) {
    link = parseLink(r, lp, raw.link);
    if (link && (!identity || credentials.workspace?.get !== "paste")) {
      r.add(lp, "ato.bad_value", "a link needs identity and a pasted workspace credential");
    }
    if (link && !SUPPORTED_CREDENTIALS.link) r.add(lp, "ato.not_supported", "linking comes in a later version");
  }
  if (credentials.person?.get === "link" && (!link?.personPage || !link.personConfirm)) {
    r.add(pathOf(crp, "person"), "ato.bad_value", "a person link needs link.personPage and link.personConfirm");
  }

  // A key placed in the address can't share its name with a call's own query entry or param.
  for (const owner of ["workspace", "person"] as const) {
    credentials[owner]?.send.forEach((p, i) => {
      if (!("query" in p)) return;
      const clash = Object.values(calls).some(
        (c) =>
          Object.hasOwn(c.query, p.query) ||
          Object.entries(c.params).some(([n, s]) => n === p.query && s.in === "query"),
      );
      if (clash) {
        r.add(
          pathOf(pathOf(pathOf(crp, owner), "send"), i),
          "ato.duplicate",
          `a call already sends "${p.query}" in the address`,
        );
      }
    });
  }

  // Each call's credential names an owner the connection declares.
  for (const [name, call] of Object.entries(calls)) {
    const need =
      call.credential === "either"
        ? ["workspace", "person"]
        : declares.workspace || declares.person
          ? [call.credential]
          : [];
    if (need.some((o) => !credentials[o as "workspace" | "person"])) {
      r.add(
        pathOf(pathOf(cp, name), "credential"),
        "ato.bad_value",
        call.credential === "either"
          ? "either needs a workspace and a person credential"
          : `the connection declares no ${call.credential} credential`,
      );
    }
  }

  return { label, host: host ?? "", headers, identity, credentials, settings, link, calls };
}

function parseHost(r: Reader, path: string, raw: unknown, settings: Record<string, SettingSpec>): HostSpec | null {
  if (typeof raw === "string") {
    const why = hostProblem(raw);
    if (why) {
      r.add(path, "ato.bad_host", why);
      return null;
    }
    return raw;
  }
  if (!isObject(raw)) {
    r.add(path, "ato.bad_host", "a name like api.example.com");
    return null;
  }
  let spec: HostSpec | null = null;
  if (raw.from === "settings") {
    r.keys(raw, path, ["from", "setting", "under"], "a host from settings takes from, setting and under");
    const setting = typeof raw.setting === "string" ? settings[raw.setting] : undefined;
    const under = raw.under === undefined ? null : connectionHost(raw.under);
    if (raw.under !== undefined && !under) r.add(pathOf(path, "under"), "ato.bad_host", "a name like example.com");
    if (!setting) r.add(pathOf(path, "setting"), "ato.bad_value", "the name of one of the connection's settings");
    else if (setting.type !== (under ? "subdomain" : "host")) {
      r.add(
        pathOf(path, "setting"),
        "ato.bad_value",
        under ? "a host under a parent reads a subdomain setting" : "a whole host reads a host setting",
      );
    }
    spec = { from: "settings", setting: String(raw.setting), under };
  } else if (raw.from === "token") {
    r.keys(raw, path, ["from", "field", "under"], "a host from the token takes from, field and under");
    if (typeof raw.field !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(raw.field)) {
      r.add(pathOf(path, "field"), "ato.bad_value", "the sign-in answer's field that holds the address");
    }
    const under = connectionHost(raw.under);
    if (!under) r.add(pathOf(path, "under"), "ato.bad_host", "a name like example.com");
    spec = { from: "token", field: String(raw.field), under: under ?? "" };
  } else {
    r.add(path, "ato.bad_host", 'a name like api.example.com, or { "from": "settings" | "token", … }');
    return null;
  }
  const kind = spec.from === "settings" ? "settings" : "token";
  if (!SUPPORTED_CREDENTIALS.hosts.includes(kind)) {
    r.add(path, "ato.not_supported", "a host the workspace sets comes in a later version");
  }
  return spec;
}

function parseSettings(r: Reader, path: string, raw: unknown): Record<string, SettingSpec> {
  const out: Record<string, SettingSpec> = {};
  if (raw === undefined) return out;
  if (!isObject(raw)) {
    r.add(path, "ato.bad_value", "settings is an object of name → setting");
    return out;
  }
  const names = Object.keys(raw);
  if (names.length > LIMITS.settingsPerConnection) {
    r.add(path, "ato.too_many", `at most ${LIMITS.settingsPerConnection} settings per connection`);
  }
  if (names.length && !SUPPORTED_CREDENTIALS.settings) {
    r.add(path, "ato.not_supported", "settings come in a later version");
  }
  for (const name of names.slice(0, LIMITS.settingsPerConnection)) {
    const p = pathOf(path, name);
    const s = raw[name];
    if (!SETTING_NAME.test(name)) {
      r.add(p, "ato.bad_name", "a setting's name is a letter then letters and digits, up to 24");
      continue;
    }
    if (!isObject(s)) {
      r.add(p, "ato.bad_value", "a setting is { label, type, … }");
      continue;
    }
    r.keys(
      s,
      p,
      ["label", "type", "required", "max", "min", "integer", "choices", "placeholder", "help"],
      "a setting takes label, type, required, max, min, integer, choices, placeholder and help",
    );
    const types = ["text", "number", "choice", "host", "subdomain"] as const;
    if (!(types as readonly unknown[]).includes(s.type)) {
      r.add(pathOf(p, "type"), "ato.bad_value", "text, number, choice, host or subdomain");
      continue;
    }
    const type = s.type as SettingSpec["type"];
    const num = (v: unknown, key: string) => {
      if (v === undefined) return null;
      if (typeof v !== "number" || !Number.isFinite(v)) {
        r.add(pathOf(p, key), "ato.bad_value", "a number");
        return null;
      }
      return v;
    };
    let max = num(s.max, "max");
    if (type === "text") {
      max = max ?? 100;
      if (max < 1 || max > 200) r.add(pathOf(p, "max"), "ato.bad_value", "a text setting holds 1 to 200 characters");
    } else if (type !== "number" && s.max !== undefined)
      r.add(pathOf(p, "max"), "ato.bad_value", "text and number only");
    const min = num(s.min, "min");
    if (s.min !== undefined && type !== "number") r.add(pathOf(p, "min"), "ato.bad_value", "number only");
    if (s.integer !== undefined && type !== "number") r.add(pathOf(p, "integer"), "ato.bad_value", "number only");
    let choices: string[] | null = null;
    if (type === "choice") {
      if (
        !Array.isArray(s.choices) ||
        s.choices.length < 1 ||
        s.choices.length > 50 ||
        s.choices.some((c) => typeof c !== "string" || !c || c.length > 100)
      ) {
        r.add(pathOf(p, "choices"), "ato.bad_value", "1 to 50 texts of up to 100 characters");
      } else choices = s.choices as string[];
    } else if (s.choices !== undefined) r.add(pathOf(p, "choices"), "ato.bad_value", "choice only");
    if (s.placeholder !== undefined && (typeof s.placeholder !== "string" || s.placeholder.length > 100)) {
      r.add(pathOf(p, "placeholder"), "ato.bad_value", "a text of up to 100 characters");
    }
    out[name] = {
      label: r.text(s.label, pathOf(p, "label"), true, 60) ?? "",
      type,
      required: r.bool(s.required, pathOf(p, "required"), true),
      max,
      min,
      integer: r.bool(s.integer, pathOf(p, "integer"), false),
      choices,
      placeholder: typeof s.placeholder === "string" ? s.placeholder : null,
      help: r.text(s.help, pathOf(p, "help"), false, 400),
    };
  }
  return out;
}

function parseLink(r: Reader, path: string, raw: unknown): LinkSpec | null {
  if (!isObject(raw)) {
    r.add(path, "ato.bad_value", "link is { path, unlink?, personPage?, personConfirm? }");
    return null;
  }
  r.keys(
    raw,
    path,
    ["path", "unlink", "personPage", "personConfirm"],
    "link takes path, unlink, personPage and personConfirm",
  );
  const plainPath = (v: unknown, key: string, required: boolean) => {
    if (v === undefined && !required) return null;
    const segments = pathTemplate(v);
    if (!segments || segments.some((s) => typeof s !== "string")) {
      r.add(pathOf(path, key), "ato.bad_path", "a path on the connection's host, with no params: /agentes/link");
      return null;
    }
    return v as string;
  };
  return {
    path: plainPath(raw.path, "path", true) ?? "",
    unlink: plainPath(raw.unlink, "unlink", false),
    personPage: raw.personPage === undefined ? null : r.endpoint(raw.personPage, pathOf(path, "personPage")),
    personConfirm: plainPath(raw.personConfirm, "personConfirm", false),
  };
}

function parseCredential(
  r: Reader,
  path: string,
  owner: "workspace" | "person",
  raw: unknown,
  calls: Record<string, CallSpec>,
  settings: Record<string, SettingSpec>,
  identity: ConnectionSpec["identity"],
): CredentialSpec | null {
  if (!isObject(raw)) {
    r.add(path, "ato.bad_value", 'a credential is { "get": "paste", parts, send, … }');
    return null;
  }
  const gets = owner === "workspace" ? WORKSPACE_GETS : PERSON_GETS;
  if (!(gets as readonly unknown[]).includes(raw.get)) {
    r.add(pathOf(path, "get"), "ato.bad_value", `a ${owner} credential's get is ${gets.join(", ")}`);
    return null;
  }
  const get = raw.get as CredentialGet;
  const spec: CredentialSpec = {
    get,
    parts: {},
    send: [],
    oauth: null,
    help: null,
    url: null,
    check: null,
    expiry: null,
  };
  if (get === "link" || get === "statement") {
    r.keys(raw, path, ["get"], `a ${get} credential takes no other key`);
    if (!identity) r.add(pathOf(path, "get"), "ato.bad_value", `${get} needs identity: the statement names the person`);
  } else {
    const allowed =
      get === "paste"
        ? ["get", "parts", "send", "help", "url", "check", "expiry"]
        : ["get", "send", "oauth", "help", "url", "check"];
    r.keys(raw, path, allowed, `a ${get} credential takes ${allowed.join(", ")}`);
    if (get === "paste") spec.parts = parseParts(r, pathOf(path, "parts"), raw.parts);
    else spec.oauth = parseOAuth(r, pathOf(path, "oauth"), raw.oauth);
    spec.send = parsePlacements(r, pathOf(path, "send"), raw.send, get, spec.parts, settings);
    spec.help = r.text(raw.help, pathOf(path, "help"), false, 400);
    if (raw.url !== undefined) {
      const url = typeof raw.url === "string" ? safeUrl(raw.url) : null;
      if (!url?.startsWith("https:")) r.add(pathOf(path, "url"), "ato.bad_url", "an https address");
      else spec.url = raw.url as string;
    }
    if (raw.check !== undefined) spec.check = parseCheck(r, pathOf(path, "check"), raw.check, calls);
    if (raw.expiry !== undefined) {
      const e = raw.expiry;
      if (!isObject(e) || typeof e.header !== "string" || !TOKEN.test(e.header) || Object.keys(e).length !== 1) {
        r.add(pathOf(path, "expiry"), "ato.bad_value", 'expiry is { "header": "<an answer header>" }');
      } else spec.expiry = { header: e.header.toLowerCase() };
    }
  }
  const supported = owner === "workspace" ? SUPPORTED_CREDENTIALS.workspace : SUPPORTED_CREDENTIALS.person;
  if (!supported.includes(get)) r.add(pathOf(path, "get"), "ato.not_supported", LATER);
  return spec;
}

function parseParts(r: Reader, path: string, raw: unknown): CredentialSpec["parts"] {
  const out: CredentialSpec["parts"] = {};
  if (!isObject(raw) || Object.keys(raw).length === 0) {
    r.add(path, "ato.bad_value", 'parts names 1 to 3 parts: { "token": { "label": … } }');
    return out;
  }
  const names = Object.keys(raw);
  if (names.length > LIMITS.credentialParts) {
    r.add(path, "ato.too_many", `at most ${LIMITS.credentialParts} parts`);
  }
  for (const name of names.slice(0, LIMITS.credentialParts)) {
    const p = pathOf(path, name);
    const part = raw[name];
    if (!PART_NAME.test(name)) {
      r.add(p, "ato.bad_name", "a part's name is a letter then letters and digits: token");
      continue;
    }
    if (!isObject(part)) {
      r.add(p, "ato.bad_value", "a part is { label, secret?, help? }");
      continue;
    }
    r.keys(part, p, ["label", "secret", "help"], "a part takes label, secret and help");
    out[name] = {
      label: r.text(part.label, pathOf(p, "label"), true, 60) ?? name,
      secret: r.bool(part.secret, pathOf(p, "secret"), true),
      help: r.text(part.help, pathOf(p, "help"), false, 200),
    };
  }
  const list = Object.values(out);
  if (list.length && !list.some((p) => p.secret)) r.add(path, "ato.bad_value", "at least one part is secret");
  if (list.length > SUPPORTED_CREDENTIALS.parts) {
    r.add(path, "ato.not_supported", "a credential of several parts comes in a later version");
  }
  return out;
}

function parsePlacements(
  r: Reader,
  path: string,
  raw: unknown,
  get: "paste" | "oauth",
  parts: CredentialSpec["parts"],
  settings: Record<string, SettingSpec>,
): Placement[] {
  const out: Placement[] = [];
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > LIMITS.placements) {
    r.add(path, "ato.bad_value", `send lists 1 to ${LIMITS.placements} places the credential goes`);
    return out;
  }
  const used = new Set<string>();
  const template = (v: unknown, p: string): Template | null => {
    const t = parseTemplate(v);
    if (!t) {
      r.add(p, "ato.bad_value", "printable text with {part} references, up to 200 characters");
      return null;
    }
    const refs = templateRefs(t);
    for (const part of refs.parts) {
      const known = get === "oauth" ? part === "access_token" : Object.hasOwn(parts, part);
      if (!known)
        r.add(
          p,
          "ato.bad_value",
          get === "oauth" ? "an OAuth credential places only {access_token}" : `no part "${part}"`,
        );
      used.add(part);
    }
    for (const s of refs.settings) if (!Object.hasOwn(settings, s)) r.add(p, "ato.bad_value", `no setting "${s}"`);
    return t;
  };
  let basic = 0;
  let authHeader = false;
  raw.forEach((item, i) => {
    const p = pathOf(path, i);
    if (!isObject(item)) {
      r.add(p, "ato.bad_value", "a place is { header, scheme?, value }, { basic } or { query, value }");
      return;
    }
    if (typeof item.header === "string") {
      r.keys(item, p, ["header", "scheme", "value"], "a header place takes header, scheme and value");
      const auth = item.header.toLowerCase() === "authorization";
      if (!auth && !headerAllowed(item.header))
        r.add(pathOf(p, "header"), "ato.bad_header", `a credential can't go in "${item.header}"`);
      if (item.scheme !== undefined && (typeof item.scheme !== "string" || !SCHEME.test(item.scheme))) {
        r.add(pathOf(p, "scheme"), "ato.bad_value", "a scheme like Bearer");
      }
      authHeader ||= auth;
      const value = template(item.value, pathOf(p, "value"));
      if (value) {
        out.push({
          header: auth ? "Authorization" : item.header,
          scheme: typeof item.scheme === "string" ? item.scheme : null,
          value,
        });
      }
      return;
    }
    if (item.basic !== undefined) {
      r.keys(item, p, ["basic"], "a basic place takes basic");
      basic++;
      const b = item.basic;
      if (!isObject(b)) {
        r.add(pathOf(p, "basic"), "ato.bad_value", "basic is { user, password }");
        return;
      }
      r.keys(b, pathOf(p, "basic"), ["user", "password"], "basic takes user and password");
      const user = template(b.user, pathOf(pathOf(p, "basic"), "user"));
      const password = template(b.password, pathOf(pathOf(p, "basic"), "password"));
      if (user && password) out.push({ basic: { user, password } });
      if (!SUPPORTED_CREDENTIALS.placements.includes("basic")) {
        r.add(p, "ato.not_supported", "Basic sign-in comes in a later version");
      }
      return;
    }
    if (typeof item.query === "string") {
      r.keys(item, p, ["query", "value"], "a query place takes query and value");
      if (!QUERY_KEY.test(item.query)) r.add(pathOf(p, "query"), "ato.bad_value", "a query parameter's name");
      const value = template(item.value, pathOf(p, "value"));
      if (value) out.push({ query: item.query, value });
      if (!SUPPORTED_CREDENTIALS.placements.includes("query")) {
        r.add(p, "ato.not_supported", "a key in the address comes in a later version");
      }
      return;
    }
    r.add(p, "ato.bad_value", "a place is { header, scheme?, value }, { basic } or { query, value }");
  });
  if (basic > 1) r.add(path, "ato.bad_value", "at most one basic place");
  if (basic && authHeader) r.add(path, "ato.bad_value", "basic and an Authorization header can't go together");
  const headers = out.flatMap((pl) => ("header" in pl ? [pl.header.toLowerCase()] : []));
  if (new Set(headers).size !== headers.length) r.add(path, "ato.bad_value", "each header once");
  if (get === "paste") {
    for (const [name, part] of Object.entries(parts)) {
      if (part.secret && !used.has(name)) r.add(path, "ato.bad_value", `the secret part "${name}" goes nowhere`);
    }
  } else if (!used.has("access_token")) r.add(path, "ato.bad_value", "the token goes somewhere: {access_token}");
  return out;
}

function parseOAuth(r: Reader, path: string, raw: unknown): OAuthSpec | null {
  if (!isObject(raw)) {
    r.add(path, "ato.bad_value", "oauth is { authorize, token, scopes, … }");
    return null;
  }
  r.keys(
    raw,
    path,
    ["authorize", "token", "revoke", "scopes", "scopeSeparator", "issuer", "clientId", "clientAuth", "params"],
    "oauth takes authorize, token, revoke, scopes, scopeSeparator, issuer, clientId, clientAuth and params",
  );
  const authorize = r.endpoint(raw.authorize, pathOf(path, "authorize"));
  const token = r.endpoint(raw.token, pathOf(path, "token"));
  const revoke = raw.revoke === undefined ? null : r.endpoint(raw.revoke, pathOf(path, "revoke"));
  const scopes = raw.scopes ?? [];
  if (!Array.isArray(scopes) || scopes.length > 30 || scopes.some((s) => typeof s !== "string" || !SCOPE.test(s))) {
    r.add(pathOf(path, "scopes"), "ato.bad_value", "up to 30 scopes");
  }
  const sep = raw.scopeSeparator ?? " ";
  if (sep !== " " && sep !== ",") r.add(pathOf(path, "scopeSeparator"), "ato.bad_value", '" " or ","');
  const issuer = raw.issuer === undefined ? null : typeof raw.issuer === "string" ? safeUrl(raw.issuer) : null;
  if (raw.issuer !== undefined && !issuer?.startsWith("https:"))
    r.add(pathOf(path, "issuer"), "ato.bad_url", "an https address");
  if (raw.clientId !== undefined && (typeof raw.clientId !== "string" || !/^[\x21-\x7E]{1,200}$/.test(raw.clientId))) {
    r.add(pathOf(path, "clientId"), "ato.bad_value", "a public client id");
  }
  const clientAuth = raw.clientAuth ?? "form";
  if (clientAuth !== "form" && clientAuth !== "basic")
    r.add(pathOf(path, "clientAuth"), "ato.bad_value", "form or basic");
  const params: Record<string, string> = {};
  if (raw.params !== undefined) {
    if (!isObject(raw.params) || Object.keys(raw.params).length > 6) {
      r.add(pathOf(path, "params"), "ato.bad_value", "up to 6 fixed parameters");
    } else {
      for (const [k, v] of Object.entries(raw.params)) {
        if (OAUTH_RESERVED.includes(k) || !QUERY_KEY.test(k) || typeof v !== "string" || !QUERY_VALUE.test(v)) {
          r.add(pathOf(pathOf(path, "params"), k), "ato.bad_value", "a fixed parameter our server doesn't set itself");
        } else params[k] = v;
      }
    }
  }
  if (!authorize || !token) return null;
  return {
    authorize,
    token,
    revoke,
    scopes: Array.isArray(scopes) ? (scopes.filter((s) => typeof s === "string") as string[]) : [],
    scopeSeparator: sep === "," ? "," : " ",
    issuer: raw.issuer === undefined ? null : String(raw.issuer),
    clientId: typeof raw.clientId === "string" ? raw.clientId : null,
    clientAuth: clientAuth === "basic" ? "basic" : "form",
    params,
  };
}

function parseCheck(r: Reader, path: string, raw: unknown, calls: Record<string, CallSpec>): CredentialSpec["check"] {
  if (!isObject(raw) || typeof raw.call !== "string") {
    r.add(path, "ato.bad_value", 'check is { "call": "<a read>", "account"?: "<a field>" }');
    return null;
  }
  r.keys(raw, path, ["call", "account"], "check takes call and account");
  const call = Object.hasOwn(calls, raw.call) ? calls[raw.call] : undefined;
  if (!call) {
    r.add(pathOf(path, "call"), "ato.unknown_call", `no call "${raw.call}" in this connection`);
    return null;
  }
  if (call.method !== "GET" || Object.values(call.params).some((p) => p.required)) {
    r.add(pathOf(path, "call"), "ato.bad_value", "the check is a read that takes no required params");
  }
  let account: string | null = null;
  if (raw.account !== undefined) {
    if (
      typeof raw.account !== "string" ||
      call.result?.kind !== "record" ||
      !Object.hasOwn(call.result.fields, raw.account)
    ) {
      r.add(pathOf(path, "account"), "ato.bad_value", "a field of the check call's record");
    } else account = raw.account;
  }
  return { call: raw.call, account };
}

function parseCall(
  r: Reader,
  path: string,
  raw: unknown,
  settings: Record<string, SettingSpec>,
  declares: { workspace: boolean; person: boolean },
): CallSpec | null {
  if (!isObject(raw)) {
    r.add(path, "ato.bad_value", "a call is { label, path, … }");
    return null;
  }
  r.keys(
    raw,
    path,
    [
      "label",
      "description",
      "method",
      "path",
      "query",
      "params",
      "result",
      "sensitive",
      "agents",
      "credential",
      "errors",
    ],
    "a call takes label, description, method, path, query, params, result, sensitive, agents, credential and errors",
  );
  const label = r.text(raw.label, pathOf(path, "label"), true, 60) ?? "";
  const description = r.text(raw.description, pathOf(path, "description"), false, 400);
  const method = (raw.method ?? "GET") as CallMethod;
  if (!(CALL_METHODS as readonly unknown[]).includes(method)) {
    r.add(pathOf(path, "method"), "ato.bad_value", "GET, POST, PUT, PATCH or DELETE");
  }
  const write = method !== "GET";
  const segments = pathTemplate(raw.path);
  if (!segments) {
    r.add(
      pathOf(path, "path"),
      "ato.bad_path",
      "a path like /repos/{owner}/{repo}: each {param} a whole segment, no %, ?, #, //, . or .., no / at the end",
    );
  }
  for (const s of segments ?? []) {
    if (typeof s === "object" && "setting" in s && !Object.hasOwn(settings, s.setting)) {
      r.add(pathOf(path, "path"), "ato.bad_path", `no setting "${s.setting}"`);
    }
  }
  const inPath = new Set((segments ?? []).flatMap((s) => (typeof s === "object" && "param" in s ? [s.param] : [])));

  const query: Record<string, string> = {};
  const qp = pathOf(path, "query");
  if (raw.query !== undefined) {
    if (!isObject(raw.query) || Object.keys(raw.query).length > 20) {
      r.add(qp, "ato.bad_value", "query is up to 20 fixed entries of name → text");
    } else {
      for (const [k, v] of Object.entries(raw.query)) {
        if (!QUERY_KEY.test(k) || typeof v !== "string" || !QUERY_VALUE.test(v)) {
          r.add(pathOf(qp, k), "ato.bad_value", "a query entry's name and its value as printable text, up to 200");
          continue;
        }
        const t = parseTemplate(v);
        for (const s of t ? templateRefs(t).settings : []) {
          if (!Object.hasOwn(settings, s)) r.add(pathOf(qp, k), "ato.bad_value", `no setting "${s}"`);
        }
        query[k] = v;
      }
    }
  }

  const params: Record<string, ParamSpec> = {};
  const pp = pathOf(path, "params");
  if (raw.params !== undefined) {
    if (!isObject(raw.params)) r.add(pp, "ato.bad_param", "params is an object of name → param");
    else {
      const names = Object.keys(raw.params);
      if (names.length > LIMITS.paramsPerCall) r.add(pp, "ato.too_many", `at most ${LIMITS.paramsPerCall} params`);
      for (const name of names.slice(0, LIMITS.paramsPerCall)) {
        const p = pathOf(pp, name);
        if (!PARAM_NAME.test(name)) {
          r.add(p, "ato.bad_param", "a param's name is a letter then letters, digits and _, up to 32");
          continue;
        }
        if (Object.hasOwn(query, name))
          r.add(p, "ato.bad_param", "a param can't share its name with a fixed query entry");
        const spec = parseParam(r, p, raw.params[name], inPath.has(name), write);
        if (spec) params[name] = spec;
      }
    }
  }
  for (const name of inPath) {
    if (!Object.hasOwn(params, name))
      r.add(pathOf(path, "path"), "ato.bad_param", `the path's {${name}} is no declared param`);
  }

  let result: ResultSpec | null = null;
  const rp = pathOf(path, "result");
  if (raw.result === undefined) {
    if (!write) r.add(rp, "ato.required", "a read says what it keeps of the answer");
  } else result = parseResult(r, rp, raw.result);

  let sensitive = write;
  if (raw.sensitive !== undefined) {
    if (!write) r.add(pathOf(path, "sensitive"), "ato.bad_value", "a read is never sensitive");
    else sensitive = r.bool(raw.sensitive, pathOf(path, "sensitive"), true);
  }
  const agents = r.bool(raw.agents, pathOf(path, "agents"), true);

  let credential: CredentialUse = declares.person ? "person" : "workspace";
  if (raw.credential !== undefined) {
    if (!(CREDENTIAL_USES as readonly unknown[]).includes(raw.credential)) {
      r.add(pathOf(path, "credential"), "ato.bad_value", "workspace, person or either");
    } else if (!declares.workspace && !declares.person) {
      r.add(pathOf(path, "credential"), "ato.bad_value", "the connection declares no credentials");
    } else credential = raw.credential as CredentialUse;
  }

  const errors: Partial<Record<ProblemCode, AtoText>> = {};
  const ep = pathOf(path, "errors");
  if (raw.errors !== undefined) {
    if (!isObject(raw.errors)) r.add(ep, "ato.bad_value", "errors is an object of problem → text");
    else {
      for (const [code, text] of Object.entries(raw.errors)) {
        if (!(PROBLEM_CODES as readonly string[]).includes(code) || code === "busy") {
          r.add(pathOf(ep, code), "ato.bad_value", `no problem "${code}" a package words`);
          continue;
        }
        const t = r.text(text, pathOf(ep, code), true, 300);
        if (t !== null) errors[code as ProblemCode] = t;
      }
    }
  }

  if (!segments) return null;
  return { label, description, method, path: segments, query, params, result, sensitive, agents, credential, errors };
}

function parseParam(r: Reader, path: string, raw: unknown, inPath: boolean, write: boolean): ParamSpec | null {
  if (!isObject(raw)) {
    r.add(path, "ato.bad_param", 'a param is { "type": "text" | "number" | "boolean", … }');
    return null;
  }
  r.keys(
    raw,
    path,
    ["type", "in", "required", "label", "max", "min", "integer", "choices"],
    "a param takes type, in, required, label, max, min, integer and choices",
  );
  const type = raw.type;
  if (type !== "text" && type !== "number" && type !== "boolean") {
    r.add(pathOf(path, "type"), "ato.bad_param", "text, number or boolean");
    return null;
  }
  const where = raw.in ?? (inPath ? "path" : write ? "body" : "query");
  if (where !== "path" && where !== "query" && where !== "body") {
    r.add(pathOf(path, "in"), "ato.bad_param", "path, query or body");
    return null;
  }
  if (inPath && where !== "path") r.add(pathOf(path, "in"), "ato.bad_param", "a {param} of the path goes in the path");
  if (!inPath && where === "path") r.add(pathOf(path, "in"), "ato.bad_param", "the path has no such {param}");
  if (where === "body" && !write) r.add(pathOf(path, "in"), "ato.bad_param", "a read sends no body");
  if (where === "path" && type === "boolean")
    r.add(pathOf(path, "type"), "ato.bad_param", "a path param is text or a number");
  const required = where === "path" ? true : r.bool(raw.required, pathOf(path, "required"), false);
  if (where === "path" && raw.required === false)
    r.add(pathOf(path, "required"), "ato.bad_param", "a path param is always required");
  let max: number | null = null;
  if (raw.max !== undefined) {
    if (typeof raw.max !== "number" || !Number.isFinite(raw.max) || type === "boolean") {
      r.add(pathOf(path, "max"), "ato.bad_param", "a number, for text and number params");
    } else max = raw.max;
  }
  if (type === "text") {
    max = max ?? 100;
    if (!Number.isInteger(max) || max < 1 || max > 500)
      r.add(pathOf(path, "max"), "ato.bad_param", "a text param holds 1 to 500 characters");
  }
  let min: number | null = null;
  if (raw.min !== undefined) {
    if (type !== "number" || typeof raw.min !== "number" || !Number.isFinite(raw.min)) {
      r.add(pathOf(path, "min"), "ato.bad_param", "number params only");
    } else min = raw.min;
  }
  if (raw.integer !== undefined && type !== "number")
    r.add(pathOf(path, "integer"), "ato.bad_param", "number params only");
  let choices: string[] | null = null;
  if (raw.choices !== undefined) {
    if (
      type !== "text" ||
      !Array.isArray(raw.choices) ||
      raw.choices.length < 1 ||
      raw.choices.length > 50 ||
      raw.choices.some((c) => typeof c !== "string" || c.length > 100)
    ) {
      r.add(pathOf(path, "choices"), "ato.bad_param", "text params only: 1 to 50 texts of up to 100 characters");
    } else choices = raw.choices as string[];
  }
  return {
    type,
    in: where,
    required,
    label: r.text(raw.label, pathOf(path, "label"), false, 60),
    max,
    min,
    integer: type === "number" && raw.integer === true,
    choices,
  };
}

const FIELD_TYPES_MAP = ["text", "number", "boolean", "date", "url", "present", "texts"] as const;

function parseResult(r: Reader, path: string, raw: unknown): ResultSpec | null {
  if (!isObject(raw)) {
    r.add(
      path,
      "ato.bad_result",
      'a result is { "fields": … }, { "at", "fields" } or { "list", "key", "max", "fields" }',
    );
    return null;
  }
  const list = raw.list !== undefined;
  r.keys(
    raw,
    path,
    list ? ["list", "key", "max", "fields"] : ["at", "fields"],
    list ? "a list result takes list, key, max and fields" : "a record result takes at and fields",
  );
  const at = resultPath(list ? raw.list : (raw.at ?? ""), true);
  if (!at) r.add(pathOf(path, list ? "list" : "at"), "ato.bad_result", 'a path like "resources.core", "" for the root');
  const fields: Record<string, FieldMap> = {};
  const fp = pathOf(path, "fields");
  if (!isObject(raw.fields) || Object.keys(raw.fields).length === 0) {
    r.add(fp, "ato.bad_result", "fields maps each name to where it is in the answer");
  } else {
    const names = Object.keys(raw.fields);
    if (names.length > LIMITS.resultFields) r.add(fp, "ato.too_many", `at most ${LIMITS.resultFields} fields`);
    for (const name of names.slice(0, LIMITS.resultFields)) {
      const p = pathOf(fp, name);
      if (!FIELD_NAME.test(name) || name === "id") {
        r.add(p, "ato.bad_result", "a field's name is a letter then letters and digits, not id");
        continue;
      }
      const f = parseField(r, p, raw.fields[name]);
      if (f) fields[name] = f;
    }
  }
  if (!at) return null;
  if (!list) return { kind: "record", at, fields };
  let key = "";
  if (typeof raw.key !== "string" || !Object.hasOwn(fields, raw.key)) {
    r.add(pathOf(path, "key"), "ato.bad_result", "key names one of its fields: each item's id");
  } else key = raw.key;
  let max: number = LIMITS.resultItems;
  if (raw.max !== undefined) {
    if (typeof raw.max !== "number" || !Number.isInteger(raw.max) || raw.max < 1 || raw.max > LIMITS.resultItems) {
      r.add(pathOf(path, "max"), "ato.bad_result", `1 to ${LIMITS.resultItems} items`);
    } else max = raw.max;
  }
  return { kind: "list", at, key, max, fields };
}

function parseField(r: Reader, path: string, raw: unknown): FieldMap | null {
  if (typeof raw === "string") {
    const p = resultPath(raw);
    if (!p) {
      r.add(path, "ato.bad_result", 'a path like "user.login": up to 8 keys');
      return null;
    }
    return { path: p, type: "text", item: [], max: 500 };
  }
  if (!isObject(raw)) {
    r.add(path, "ato.bad_result", 'a field is a path, or { "path", "type"?, "item"?, "max"? }');
    return null;
  }
  r.keys(raw, path, ["path", "type", "item", "max"], "a field takes path, type, item and max");
  const p = resultPath(raw.path);
  if (!p) r.add(pathOf(path, "path"), "ato.bad_result", 'a path like "user.login": up to 8 keys');
  const type = raw.type ?? "text";
  if (!(FIELD_TYPES_MAP as readonly unknown[]).includes(type)) {
    r.add(pathOf(path, "type"), "ato.bad_result", FIELD_TYPES_MAP.join(", "));
    return null;
  }
  let item: string[] = [];
  if (raw.item !== undefined) {
    const i = type === "texts" ? resultPath(raw.item, true) : null;
    if (!i) r.add(pathOf(path, "item"), "ato.bad_result", "texts only: where the text is in each element");
    else item = i;
  }
  let max = 500;
  if (raw.max !== undefined) {
    if (type !== "text" || typeof raw.max !== "number" || !Number.isInteger(raw.max) || raw.max < 1 || raw.max > 4000) {
      r.add(pathOf(path, "max"), "ato.bad_result", "text only: 1 to 4000 characters");
    } else max = raw.max;
  }
  if (!p) return null;
  return { path: p, type: type as FieldMap["type"], item, max };
}

/** The headers a connection's credentials go in, lowercase: no fixed header may name one. */
function placementHeaders(credentials: ConnectionSpec["credentials"]): Set<string> {
  const out = new Set<string>();
  for (const c of [credentials.workspace, credentials.person]) {
    for (const p of c?.send ?? []) {
      if ("header" in p) out.add(p.header.toLowerCase());
      if ("basic" in p) out.add("authorization");
    }
  }
  return out;
}

/** Checks across files: a connection's name is not a table's, so agents' tool names stay apart. */
export function checkConnections(connections: Connections, schema: DataSchema, issues: IssueList) {
  for (const name of Object.keys(connections)) {
    if (Object.hasOwn(schema.tables, name)) {
      issues.add(FILE, pathOf("connections", name), "ato.duplicate", `a table is also named "${name}"`);
    }
  }
}

/** Message keys `connections.json` uses, with where (they must exist in the default language). */
export function connectionMessages(connections: Connections): { path: string; key: string }[] {
  const out: { path: string; key: string }[] = [];
  const add = (path: string, t: unknown) => {
    if (isMessage(t)) out.push({ path, key: t.t });
  };
  for (const [name, c] of Object.entries(connections)) {
    const p = pathOf("connections", name);
    add(pathOf(p, "label"), c.label);
    for (const owner of ["workspace", "person"] as const) {
      const cred = c.credentials[owner];
      if (!cred) continue;
      const cp = pathOf(pathOf(p, "credentials"), owner);
      add(pathOf(cp, "help"), cred.help);
      for (const [part, spec] of Object.entries(cred.parts)) {
        add(pathOf(pathOf(pathOf(cp, "parts"), part), "label"), spec.label);
        add(pathOf(pathOf(pathOf(cp, "parts"), part), "help"), spec.help);
      }
    }
    for (const [s, spec] of Object.entries(c.settings)) {
      add(pathOf(pathOf(pathOf(p, "settings"), s), "label"), spec.label);
      add(pathOf(pathOf(pathOf(p, "settings"), s), "help"), spec.help);
    }
    for (const [callName, call] of Object.entries(c.calls)) {
      const cp = pathOf(pathOf(p, "calls"), callName);
      add(pathOf(cp, "label"), call.label);
      add(pathOf(cp, "description"), call.description);
      for (const [param, spec] of Object.entries(call.params))
        add(pathOf(pathOf(pathOf(cp, "params"), param), "label"), spec.label);
      for (const [code, text] of Object.entries(call.errors)) add(pathOf(pathOf(cp, "errors"), code), text);
    }
  }
  return out;
}

// ── Building a request ────────────────────────────────────────────────────────────────────────────────────────────

const blank = (v: unknown) => v === null || v === undefined || v === "";

/** One param's value as sent, or why it can't be. */
export function paramValue(
  name: string,
  spec: ParamSpec,
  v: unknown,
): { ok: true; value: string | number | boolean } | { ok: false; why: string } {
  if (spec.type === "text") {
    const s = typeof v === "number" && Number.isFinite(v) ? String(v) : v;
    if (typeof s !== "string") return { ok: false, why: `${name} is a text` };
    if (s.length > (spec.max ?? 100)) return { ok: false, why: `${name} is longer than ${spec.max ?? 100}` };
    if (spec.choices && !spec.choices.includes(s)) return { ok: false, why: `${name} isn't one of its choices` };
    return { ok: true, value: s };
  }
  if (spec.type === "number") {
    if (typeof v !== "number" || !Number.isFinite(v)) return { ok: false, why: `${name} is a number` };
    if (spec.integer && !Number.isInteger(v)) return { ok: false, why: `${name} is a whole number` };
    if (spec.min !== null && v < spec.min) return { ok: false, why: `${name} is below ${spec.min}` };
    if (spec.max !== null && v > spec.max) return { ok: false, why: `${name} is above ${spec.max}` };
    return { ok: true, value: v };
  }
  if (typeof v !== "boolean") return { ok: false, why: `${name} is true or false` };
  return { ok: true, value: v };
}

/** A path segment's value, encoded, or why not: `.`, `..` and anything past 200 characters once encoded stay out. */
function segmentOf(
  name: string,
  value: string | number | boolean,
): { ok: true; value: string } | { ok: false; why: string } {
  const raw = String(value);
  if (raw === "." || raw === ".." || raw === "") return { ok: false, why: `${name} can't be "${raw}"` };
  const encoded = encodeURIComponent(raw);
  if (encoded.length > 200) return { ok: false, why: `${name} is too long` };
  return { ok: true, value: encoded };
}

export type BuiltRequest =
  | { ok: true; path: string; query: [string, string][]; body: Record<string, string | number | boolean> | null }
  | { ok: false; why: string };

/**
 * The path and query of a call from its params, or why not. Never builds anything the declaration doesn't allow: a
 * value fills a whole segment, encoded (`/`, `?`, `#` and `%` become inert), and the query is the fixed entries then
 * the query params present, in declaration order. `settings` fills `{settings.x}`; one unset refuses the request.
 */
export function buildRequest(
  call: CallSpec,
  params: Readonly<Record<string, unknown>>,
  settings: Readonly<Record<string, string | number>> = {},
): BuiltRequest {
  for (const name of Object.keys(params)) {
    if (!Object.hasOwn(call.params, name)) return { ok: false, why: `unknown param ${name}` };
  }
  const values: Record<string, string | number | boolean> = {};
  for (const [name, spec] of Object.entries(call.params)) {
    const v = Object.hasOwn(params, name) ? params[name] : undefined;
    if (blank(v)) {
      if (spec.required) return { ok: false, why: `${name} is required` };
      continue;
    }
    const checked = paramValue(name, spec, v);
    if (!checked.ok) return checked;
    values[name] = checked.value;
  }
  const segments: string[] = [];
  for (const s of call.path) {
    if (typeof s === "string") segments.push(s);
    else if ("param" in s) {
      const v = values[s.param];
      if (v === undefined) return { ok: false, why: `${s.param} is required` };
      const seg = segmentOf(s.param, v);
      if (!seg.ok) return seg;
      segments.push(seg.value);
    } else {
      const v = Object.hasOwn(settings, s.setting) ? settings[s.setting] : undefined;
      if (blank(v)) return { ok: false, why: `the setting ${s.setting} isn't set` };
      const seg = segmentOf(s.setting, v as string | number);
      if (!seg.ok) return seg;
      segments.push(seg.value);
    }
  }
  const query: [string, string][] = [];
  for (const [k, v] of Object.entries(call.query)) {
    const t = parseTemplate(v);
    const filled = t && templateRefs(t).settings.length ? fillTemplate(t, {}, settings) : v;
    if (filled === null) return { ok: false, why: `a setting of ${k} isn't set` };
    query.push([k, filled]);
  }
  for (const [name, spec] of Object.entries(call.params)) {
    if (spec.in !== "query" || values[name] === undefined) continue;
    query.push([name, String(values[name])]);
  }
  let body: Record<string, string | number | boolean> | null = null;
  if (call.method !== "GET") {
    for (const [name, spec] of Object.entries(call.params)) {
      if (spec.in !== "body" || values[name] === undefined) continue;
      body ??= {};
      body[name] = values[name] as string | number | boolean;
    }
  }
  return { ok: true, path: `/${segments.join("/")}`, query, body };
}

/** A call's path as declared, for the audit log and agents' cards: `/repos/{owner}/{repo}/pulls`. */
export function pathText(call: Pick<CallSpec, "path">): string {
  return `/${call.path.map((s) => (typeof s === "string" ? s : "param" in s ? `{${s.param}}` : `{settings.${s.setting}}`)).join("/")}`;
}

// ── Reading an answer ─────────────────────────────────────────────────────────────────────────────────────────────

function walk(json: unknown, path: readonly string[]): unknown {
  let at: unknown = json;
  for (const key of path) {
    if (Array.isArray(at)) {
      if (!/^\d+$/.test(key)) return undefined;
      at = at[Number(key)];
    } else if (isObject(at)) at = Object.hasOwn(at, key) ? at[key] : undefined;
    else return undefined;
  }
  return at;
}

/** Cut to `max` characters, never in the middle of a surrogate pair. */
function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const code = s.charCodeAt(max - 1);
  return s.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}

const asText = (v: unknown, max: number): string | null =>
  typeof v === "string"
    ? cut(v, max)
    : typeof v === "number" && Number.isFinite(v)
      ? String(v)
      : typeof v === "boolean"
        ? String(v)
        : null;

function fieldValue(field: FieldMap, node: unknown): unknown {
  const v = walk(node, field.path);
  switch (field.type) {
    case "text":
      return asText(v, field.max);
    case "number":
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    case "boolean":
      return typeof v === "boolean" ? v : null;
    case "date":
      return typeof v === "string" && v.length <= 64 && !Number.isNaN(Date.parse(v)) ? v : null;
    case "url":
      return typeof v === "string" && v.length <= 2048 ? safeUrl(v) : null;
    case "present":
      return v !== null && v !== undefined;
    case "texts": {
      if (!Array.isArray(v)) return [];
      const out: string[] = [];
      for (const el of v) {
        if (out.length >= 50) break;
        const t = asText(field.item.length ? walk(el, field.item) : el, 200);
        if (t !== null) out.push(t);
      }
      return out;
    }
  }
}

function recordOf(fields: Record<string, FieldMap>, node: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(fields)) out[name] = fieldValue(f, node);
  return out;
}

/**
 * A JSON answer as the call's result says, or not ok when its shape doesn't fit (`at` not an object, `list` not an
 * array) or the mapped value passes `LIMITS.callResultBytes`. A field the answer lacks is null: a service adding or
 * dropping a field never breaks a screen.
 */
export function mapResult(result: ResultSpec, json: unknown): { ok: true; value: CallValue } | { ok: false } {
  const node = walk(json, result.at);
  let value: CallValue;
  if (result.kind === "record") {
    if (!isObject(node)) return { ok: false };
    value = recordOf(result.fields, node);
  } else {
    if (!Array.isArray(node)) return { ok: false };
    const seen = new Set<string>();
    const list: Record<string, unknown>[] = [];
    for (const item of node.slice(0, result.max)) {
      if (!isObject(item)) continue;
      const record = recordOf(result.fields, item);
      const key = record[result.key];
      if (key === null || key === undefined || typeof key === "object") continue;
      const id = String(key);
      if (seen.has(id)) continue;
      seen.add(id);
      list.push({ id, ...record });
    }
    value = list;
  }
  if (new TextEncoder().encode(JSON.stringify(value)).length > LIMITS.callResultBytes) return { ok: false };
  return { ok: true, value };
}

// ── Problems ──────────────────────────────────────────────────────────────────────────────────────────────────────

const HOUR = 3_600_000;

/** When a service says to try again: `retry-after`, `x-ratelimit-reset`, `ratelimit-reset`, else in a minute; at most an hour. */
function retryAtOf(headers: { get(name: string): string | null }, now: Date): string {
  const t = now.getTime();
  let at: number | null = null;
  const after = headers.get("retry-after")?.trim();
  if (after) {
    if (/^\d+$/.test(after)) at = t + Number(after) * 1000;
    else {
      const d = Date.parse(after);
      if (!Number.isNaN(d)) at = d;
    }
  }
  const reset = headers.get("x-ratelimit-reset")?.trim();
  if (at === null && reset && /^\d+$/.test(reset)) at = Number(reset) * 1000;
  const later = headers.get("ratelimit-reset")?.trim();
  if (at === null && later && /^\d+$/.test(later)) at = t + Number(later) * 1000;
  return new Date(Math.min(Math.max(at ?? t + 60_000, t), t + HOUR)).toISOString();
}

/** A service owner's own error codes (ADR 0276 §8), read from identity hosts only. */
const VENDOR_PROBLEMS: Record<string, ProblemCode> = {
  account_not_linked: "key_refused",
  link_pending: "link_pending",
  person_not_linked: "account_missing",
  person_disabled: "account_refused",
  forbidden: "forbidden",
  integration_forbidden: "forbidden",
  invalid_identity: "unavailable",
  replayed: "unavailable",
  rate_limited: "rate_limited",
};

/**
 * The problem in a non-2xx answer, from its status and the few headers that say when to retry; an identity host's
 * `agentes_error`, when given, wins over the status.
 */
export function problemOf(
  status: number,
  headers: { get(name: string): string | null },
  now: Date,
  agentesError?: string,
): CallProblem {
  const vendor =
    agentesError && Object.hasOwn(VENDOR_PROBLEMS, agentesError) ? VENDOR_PROBLEMS[agentesError] : undefined;
  const of = (code: ProblemCode): CallProblem => ({
    code,
    status,
    retryAt: code === "rate_limited" ? retryAtOf(headers, now) : null,
  });
  if (vendor) return of(vendor);
  if (status >= 300 && status < 400) return of("moved");
  if (status === 401) return of("key_refused");
  if (status === 429) return of("rate_limited");
  if (status === 403) {
    return headers.get("x-ratelimit-remaining")?.trim() === "0" || headers.get("retry-after")
      ? of("rate_limited")
      : of("forbidden");
  }
  if (status === 404 || status === 410) return of("not_found");
  if (status >= 400 && status < 500) return of("rejected");
  return of("unavailable");
}

/** The most severe of some problems (the order of `PROBLEM_CODES`), or null. */
export function worstProblem<T extends { code: ProblemCode }>(problems: readonly (T | null)[]): T | null {
  let worst: T | null = null;
  for (const p of problems) {
    if (p && (!worst || PROBLEM_CODES.indexOf(p.code) < PROBLEM_CODES.indexOf(worst.code))) worst = p;
  }
  return worst;
}

// ── Capabilities ──────────────────────────────────────────────────────────────────────────────────────────────────

/** JSON with every object's keys sorted, so two equal values always write the same text. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (isObject(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * How a connection's credential is sent (ADR 0276 §3): its kind, its placements and, for OAuth, the token endpoint's
 * host. An update that changes it removes the saved credentials, and a bound item's seal names it, so a key can never
 * be sent another way than the one it was saved for. Null when the connection declares no credential for `owner`.
 */
export function sendTagOf(spec: ConnectionSpec, owner: "workspace" | "person"): string | null {
  const c = spec.credentials[owner];
  if (!c) return null;
  const token = c.oauth ? new URL(c.oauth.token).host : null;
  return canonical({ get: c.get, send: c.send, token });
}

/** A connection's host as the review shows it: the fixed name, `*.<parent>` for a subdomain, else `""`. */
export function capabilityHost(host: HostSpec): string {
  if (typeof host === "string") return host;
  if (host.from === "settings" && host.under) return `*.${host.under}`;
  return "";
}

export function connectionCapabilities(connections: Connections): ConnectionCapability[] {
  return Object.entries(connections)
    .map(([name, c]): ConnectionCapability => {
      const calls = Object.entries(c.calls);
      const placements = [...(c.credentials.workspace?.send ?? []), ...(c.credentials.person?.send ?? [])];
      const secretParts = new Set(
        [c.credentials.workspace, c.credentials.person].flatMap((cr) =>
          Object.entries(cr?.parts ?? {}).flatMap(([n, p]) => (p.secret ? [n] : [])),
        ),
      );
      const hasSecret = (t: Template) => templateRefs(t).parts.some((p) => secretParts.has(p) || p === "access_token");
      return {
        name,
        host: capabilityHost(c.host),
        credentials: { workspace: c.credentials.workspace?.get ?? null, person: c.credentials.person?.get ?? null },
        sendTags: { workspace: sendTagOf(c, "workspace"), person: sendTagOf(c, "person") },
        queryKey: placements.some((p) => "query" in p && hasSecret(p.value)),
        password: placements.some((p) => "basic" in p && hasSecret(p.basic.password)),
        identity: c.identity !== null,
        shares: [...(c.identity?.share ?? [])].sort(),
        link: c.link ? { personPage: c.link.personPage ? new URL(c.link.personPage).host : null } : null,
        reads: calls
          .filter(([, k]) => k.method === "GET")
          .map(([n]) => n)
          .sort(),
        writes: calls
          .filter(([, k]) => k.method !== "GET")
          .map(([n]) => n)
          .sort(),
        sensitive: calls
          .filter(([, k]) => k.sensitive)
          .map(([n]) => n)
          .sort(),
        agents: calls
          .filter(([, k]) => k.agents)
          .map(([n]) => n)
          .sort(),
      };
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** What `after`'s connections can do that `before`'s couldn't (ADR 0276 §9); a new read on a known one asks nothing. */
export function connectionChanges(
  before: readonly ConnectionCapability[],
  after: readonly ConnectionCapability[],
): string[] {
  const out: string[] = [];
  const old = new Map(before.map((c) => [c.name, c]));
  for (const c of after) {
    const was = old.get(c.name);
    if (!was || was.host !== c.host) out.push(`connection:${c.name}`);
    if ((c.identity && !was?.identity) || c.shares.some((s) => !was?.shares.includes(s))) {
      out.push(`connection.identity:${c.name}`);
    }
    for (const owner of ["workspace", "person"] as const) {
      const before = was?.sendTags?.[owner] ?? null;
      const now = c.sendTags?.[owner] ?? null;
      if (was && before !== null && now !== null && before !== now) {
        out.push(`connection.credentials:${c.name}`);
        break;
      }
    }
    if (c.credentials.person && !was?.credentials.person) out.push(`connection.person:${c.name}`);
    for (const w of c.writes) if (!was?.writes.includes(w)) out.push(`connection.write:${c.name}.${w}`);
    for (const s of was?.sensitive ?? []) {
      if (c.writes.includes(s) && !c.sensitive.includes(s)) out.push(`connection.sensitive:${c.name}.${s}`);
    }
    for (const a of c.agents) if (!was?.agents.includes(a)) out.push(`connection.agents:${c.name}.${a}`);
  }
  return out;
}
