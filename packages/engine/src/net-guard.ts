import { lookup } from "node:dns/promises";
import type { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { OutboundAddressError } from "@agenteschat/adapters";
import { ValidationError } from "./errors";

/** Resolves a host name to its addresses (injected in tests). */
export type ResolveHost = (host: string) => Promise<string[]>;

export const resolveHostDns: ResolveHost = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

function ipv4Parts(ip: string) {
  return ip.split(".").map((p) => Number(p));
}

/**
 * The eight 16-bit groups of a valid IPv6 literal, in any notation: compressed
 * (`::`), full, or with an embedded dotted IPv4 tail. Classifying the groups (not
 * a prefix string) is what keeps the range checks from being fooled by an
 * alternate spelling of the same address, such as a hex IPv4-mapped form.
 */
type Ipv6Groups = [number, number, number, number, number, number, number, number];

function ipv6Groups(ip: string): Ipv6Groups | null {
  let s = ip;
  const dotted = /:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (dotted) {
    const [b0 = 0, b1 = 0, b2 = 0, b3 = 0] = dotted.slice(1, 5).map(Number);
    if ([b0, b1, b2, b3].some((n) => n > 255)) return null;
    s = `${s.slice(0, dotted.index + 1)}${((b0 << 8) | b1).toString(16)}:${((b2 << 8) | b3).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === "" ? [] : part.split(":").map((x) => Number.parseInt(x, 16)));
  const head = parse(halves[0] ?? "");
  const tail = halves.length === 2 ? parse(halves[1] ?? "") : [];
  const groups = halves.length === 2 ? [...head, ...new Array(8 - head.length - tail.length).fill(0), ...tail] : head;
  if (groups.length !== 8 || groups.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return null;
  return groups as Ipv6Groups;
}

const dottedQuad = (high: number, low: number) => `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;

/**
 * The IPv4 address an IPv6 one hands to the socket: IPv4-mapped (`::ffff:a.b.c.d`) and IPv4-compatible
 * (`::a.b.c.d`), in any notation. This also reads `::1` and `::` as 0.0.0.1 and 0.0.0.0.
 */
function mappedIpv4(g: Ipv6Groups): string | null {
  if (g.slice(0, 5).every((n) => n === 0) && (g[5] === 0 || g[5] === 0xffff)) return dottedQuad(g[6], g[7]);
  return null;
}

/** NAT64's well-known prefix `64:ff9b::/96`, its local-use `64:ff9b:1::/48`, and the rest of `64:ff9b::/32`. */
const isNat64Space = (g: Ipv6Groups) => g[0] === 0x64 && g[1] === 0xff9b;

/**
 * The IPv4 address a translator or relay delivers an IPv6 one to (ADR 0276 §6.2): NAT64 (`64:ff9b::/96`, and
 * `64:ff9b:1::/48` laid out as a /96, the last 32 bits) and 6to4 (`2002::/16`, bits 16 to 47). On a network that
 * translates NAT64, `64:ff9b::a00:5` reaches 10.0.0.5, so it's judged as 10.0.0.5. Any other layout in `64:ff9b::/32`
 * reads as null here and is refused by `isBlockedAddress`: where its IPv4 part sits depends on the translator.
 */
function tunneledIpv4(g: Ipv6Groups): string | null {
  if (isNat64Space(g) && (g[2] === 0 || g[2] === 1) && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    return dottedQuad(g[6], g[7]);
  }
  if (g[0] === 0x2002) return dottedQuad(g[1], g[2]);
  return null;
}

/** Teredo (`2001::/32`): the IPv4 address it reaches is hidden in the address and goes through a relay. */
const isTeredo = (g: Ipv6Groups) => g[0] === 0x2001 && g[1] === 0;

/** Private, loopback, link-local (cloud metadata), CGNAT, multicast and reserved addresses. */
export function isBlockedAddress(address: string): boolean {
  let ip = address.toLowerCase();
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  if (isIP(ip) === 6) {
    const g = ipv6Groups(ip);
    if (!g) return true; // can't be classified → treat as internal
    // An IPv4 address carried in IPv6 is what the socket, a translator or a relay connects to: check it under the
    // IPv4 rules. Public IPv4 this way stays allowed (an IPv6-only server with DNS64 still reaches IPv4 services).
    const v4 = mappedIpv4(g) ?? tunneledIpv4(g);
    if (v4) return isBlockedAddress(v4);
    if (isNat64Space(g) || isTeredo(g)) return true;
    if ((g[0] & 0xfe00) === 0xfc00) return true; // unique local fc00::/7 (incl. fd00:ec2::254)
    if ((g[0] & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
    if ((g[0] & 0xff00) === 0xff00) return true; // multicast ff00::/8
    return false;
  }
  if (isIP(ip) === 4) {
    const [a = 0, b = 0] = ipv4Parts(ip);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local, incl. 169.254.169.254 metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    return a >= 224; // multicast and reserved
  }
  return true; // not an IP at all
}

/**
 * The addresses no setting lets through: loopback and unspecified, link-local (the cloud metadata address
 * 169.254.169.254 among them), the other clouds' metadata addresses (AWS's fd00:ec2::254, Alibaba's
 * 100.100.100.200), multicast and reserved, and anything that isn't an address.
 */
function alwaysBlocked(address: string): boolean {
  const ip = plainAddress(address);
  if (isIP(ip) === 4) {
    const [a = 0, b = 0] = ipv4Parts(ip);
    // 100.100.100.200: Alibaba Cloud's metadata address, inside the CGNAT range Tailscale uses.
    return a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224 || ip === "100.100.100.200";
  }
  const g = isIP(ip) === 6 ? ipv6Groups(ip) : null;
  if (!g) return true;
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00) return true;
  if (isNat64Space(g) || isTeredo(g)) return true; // a layout `plainAddress` can't read, or a relay's hidden address
  return g[0] === 0xfd00 && g[1] === 0xec2 && g.slice(2, 7).every((n) => n === 0) && g[7] === 0x254;
}

/**
 * An address as the socket sees it: no brackets, lowercase, and an IPv4 address carried in IPv6 (mapped,
 * compatible, NAT64 or 6to4) as IPv4, so the operator's ranges and the always-refused list read it as the IPv4
 * address it reaches.
 */
function plainAddress(address: string): string {
  let ip = address.toLowerCase();
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  if (isIP(ip) !== 6) return ip;
  const g = ipv6Groups(ip);
  return (g && (mappedIpv4(g) ?? tunneledIpv4(g))) || ip;
}

let allowedHosts: readonly string[] = [];
let allowedRanges: BlockList | null = null;
/** Loopback addresses written in `OUTBOUND_ALLOW_CIDRS` one by one: a range never opens loopback, `0.0.0.0/0` included. */
let listedLoopback: ReadonlySet<string> = new Set();

/** Whether a host matches `OUTBOUND_ALLOW_HOSTS`: the name itself, or under a `*.suffix` (never the suffix alone). */
function hostOnAllowList(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allowedHosts.some((entry) => (entry.startsWith("*.") ? h.endsWith(entry.slice(1)) : h === entry));
}

/** Whether an address is in `OUTBOUND_ALLOW_CIDRS`, as the socket sees it or as written (`::1` is listed as `::1`). */
function rangeAllowed(address: string): boolean {
  const ranges = allowedRanges;
  if (!ranges) return false;
  return [plainAddress(address), address.toLowerCase().replace(/^\[|\]$/g, "")].some((ip) => {
    const family = isIP(ip);
    return !!family && ranges.check(ip, family === 6 ? "ipv6" : "ipv4");
  });
}

/**
 * This machine's own loopback, as the socket reaches it: `127.0.0.0/8`, `::1`, and IPv4 loopback mapped into IPv6.
 * Not a NAT64 or 6to4 form of 127.x: that goes to a translator's or relay's loopback, never this machine's.
 */
function isLoopback(address: string): boolean {
  const raw = address.toLowerCase().replace(/^\[|\]$/g, "");
  const g = isIP(raw) === 6 ? ipv6Groups(raw) : null;
  if (g?.slice(0, 7).every((n) => n === 0) && g[7] === 1) return true;
  const ip = g ? mappedIpv4(g) : raw;
  return !!ip && isIP(ip) === 4 && ip.startsWith("127.");
}

/**
 * Loopback a custom MCP server reaches (`localMcp`): only what the operator listed literally, `127.0.0.1` or `::1`
 * in `OUTBOUND_ALLOW_CIDRS` or `localhost` in `OUTBOUND_ALLOW_HOSTS`. A listed name or suffix that resolves to
 * loopback doesn't count: its DNS isn't the operator's word that this machine is meant.
 */
const loopbackListed = (address: string, host: string) =>
  listedLoopback.has(plainAddress(address)) || (host === "localhost" && allowedHosts.includes("localhost"));

/**
 * The networks a self-hosted server's operator lets typed-in addresses reach (`OUTBOUND_ALLOW_HOSTS`,
 * `OUTBOUND_ALLOW_CIDRS`, ADR 0210): a Tailscale tailnet, a LAN. Set once at boot; called with nothing, it clears
 * both. Hosts are names (`nas.example.com`) or suffixes (`*.tail1234.ts.net`); ranges are CIDRs or single addresses.
 * Throws on an entry that isn't one (the config refuses those first).
 */
export function allowOutbound(list: { hosts?: readonly string[]; cidrs?: readonly string[] } = {}) {
  allowedHosts = (list.hosts ?? []).map((h) => h.trim().toLowerCase().replace(/\.$/, "")).filter(Boolean);
  const cidrs = (list.cidrs ?? []).map((c) => c.trim()).filter(Boolean);
  listedLoopback = new Set(
    cidrs
      .map((c) => c.split("/"))
      .filter(([address = "", bits]) => isLoopback(address) && (bits === undefined || bits === "32" || bits === "128"))
      .map(([address = ""]) => plainAddress(address)),
  );
  if (cidrs.length === 0) {
    allowedRanges = null;
    return;
  }
  const ranges = new BlockList();
  for (const entry of cidrs) {
    const [address = "", bits] = entry.split("/");
    const family = isIP(address);
    if (!family) throw new Error(`Not an address or a CIDR range: ${entry}`);
    const type = family === 6 ? "ipv6" : "ipv4";
    if (bits === undefined) ranges.addAddress(address, type);
    else ranges.addSubnet(address, Number(bits), type);
  }
  allowedRanges = ranges;
}

/**
 * Whether the guard refuses to connect to `address` for `host`: a blocked address (`isBlockedAddress`) unless the
 * operator let it through (`allowOutbound`'s host or range), and never one of `alwaysBlocked`'s. With `publicOnly`
 * (an address a package's publisher chose, ADR 0276 §6.2), every blocked address, whatever the operator listed.
 */
function refusedAddress(address: string, host: string, reach: OutboundReach = {}): boolean {
  if (reach.publicOnly) return isBlockedAddress(address);
  if (reach.localMcp && isLoopback(address)) return !loopbackListed(address, host);
  if (!isBlockedAddress(address)) return false;
  if (alwaysBlocked(address)) return true;
  return !(hostOnAllowList(host) || rangeAllowed(address));
}

/** Names that only mean this machine: refused whatever is allowed. */
const loopbackName = (host: string) => host === "localhost" || host.endsWith(".localhost");

/**
 * Names that never leave the local network, refused without being resolved, unless the operator allowed the host.
 * Loopback names are refused always, but `localhost` itself for a custom MCP server where the operator listed it.
 * With `publicOnly`, every name that isn't a public DNS name (`isPublicHostName`), whatever the operator listed: a
 * package's host is checked the same way when the package is read (`connectionHost` in `@agenteschat/ato`).
 */
function internalNameRefused(host: string, reach: OutboundReach = {}): boolean {
  if (reach.publicOnly) return !isIP(host) && !isPublicHostName(host);
  if (loopbackName(host)) return !(reach.localMcp && host === "localhost" && allowedHosts.includes("localhost"));
  if (!(host.endsWith(".local") || host.endsWith(".internal"))) return false;
  return !hostOnAllowList(host);
}

/**
 * The refusal of an address on a private network, with its host (logged by the server, named by the apps along with
 * the settings that would allow it).
 */
export const internalAddress = (host: string) =>
  new ValidationError("This address points to an internal network", "url.internal", { host });

/** An http:// address for a custom MCP server whose host isn't on the operator's lists (or is public). */
const httpNotListed = (host: string) =>
  new ValidationError(
    "Use an https:// address: http:// reaches only private hosts this server's operator listed",
    "url.http_not_listed",
    { host },
  );

/**
 * What a check lets through past the defaults. `localMcp`: the address of a custom MCP server (ADR 0210, MCP
 * addendum): on hosts and ranges the operator listed, http:// too, and loopback listed literally. An http:// address
 * still never reaches a public host, where what it carries (a key, a token) would cross the internet in clear text.
 *
 * `publicOnly` narrows instead (ADR 0276 §6.2): only public addresses, the operator's lists and private mode never
 * apply, and it wins over `localMcp`. For an address a package's publisher chose (an extension's outside service):
 * the lists are right for an address a workspace's admin typed, wrong for one a DNS record its publisher controls
 * could point anywhere.
 */
export interface OutboundReach {
  localMcp?: boolean;
  publicOnly?: boolean;
}

/** The reach a check runs with: `publicOnly` drops `localMcp`. */
const reachOf = (reach: OutboundReach): OutboundReach =>
  reach.publicOnly ? { publicOnly: true } : { localMcp: reach.localMcp === true };

/**
 * Checks a URL a person typed for an outbound connection (custom MCP
 * servers, an org's own storage endpoint): https only, no credentials in
 * it, and neither the host nor any address it resolves to may be private,
 * loopback, link-local or a cloud metadata address (SSRF). DNS can change
 * between this check and the request; the check still stops the obvious
 * cases and every typed-in internal name. Private addresses pass only where
 * the operator allowed them (`allowOutbound`'s hosts and ranges), and then
 * `outboundFetch` checks them again at connect time; loopback and metadata
 * never pass. A custom MCP server's address (`reach.localMcp`) may also be
 * http:// or loopback where the operator listed it (`OutboundReach`).
 */
export async function assertPublicHttpsUrl(
  raw: string,
  resolve: ResolveHost = resolveHostDns,
  reach: OutboundReach = {},
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ValidationError("Invalid address", "url.invalid");
  }
  const checks = reachOf(reach);
  const http = checks.localMcp === true && url.protocol === "http:";
  if (url.protocol !== "https:" && !http) throw new ValidationError("Use an https:// address", "url.https_required");
  if (url.username || url.password)
    throw new ValidationError("The address can't have a user or password", "url.credentials");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (internalNameRefused(host, checks)) throw internalAddress(host);
  let addresses: string[] = [host];
  if (!isIP(host)) {
    try {
      addresses = await resolve(host);
    } catch {
      throw new ValidationError(`Couldn't find ${host}`, "url.not_found", { host });
    }
  }
  if (addresses.length === 0 || addresses.some((address) => refusedAddress(address, host, checks))) {
    throw internalAddress(host);
  }
  if (http && addresses.some((address) => !isBlockedAddress(address))) throw httpNotListed(host);
  return url;
}

const HOST_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/**
 * Name suffixes that never leave a local network: loopback, mDNS, private use and the special-use ones, and the two
 * private-use names commonly seen in corporate networks. `@agenteschat/ato` keeps the same list for a package's hosts
 * (ADR 0276 §3.3; a test compares them).
 */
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

/**
 * A `Host` header, or a host an operator typed, as one comparable hostname: lower case, one trailing dot dropped.
 * Null for anything else: a port, an IP address (bracketed or not), a single label, a scheme, path or user, a label
 * past 63 characters or a name past 253. The one place every check of a registered host (ADR 0194) reads it.
 */
export function normalizeHost(value: string | null | undefined): string | null {
  if (!value) return null;
  const h = value.toLowerCase().replace(/\.$/, "");
  if (h.length > 253 || isIP(h) || !HOST_NAME.test(h)) return null;
  return h.split(".").every((label) => label.length <= 63) ? h : null;
}

/**
 * Whether a host is a public DNS name, from the name alone (nothing is resolved): dotted, not an IP
 * address, not `localhost` and under no local-only suffix. For a name others read as this server's own
 * (a Web Push contact), never as a check before connecting (`publicHostAddress` resolves).
 */
export function isPublicHostName(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  if (isIP(h) || !HOST_NAME.test(h)) return false;
  return !LOCAL_SUFFIXES.some((suffix) => h.endsWith(suffix));
}

/**
 * A host a person typed for a direct connection (a database): an address
 * to connect to that is not private, loopback, link-local or metadata.
 * Resolved on every new connection (DNS rebinding); the caller connects to
 * the returned address, never to the name again. `internet`: whether people
 * and services on the internet reach it (this server's own address), so the
 * operator's allow-lists (`allowOutbound`) don't make a private one count.
 */
export async function publicHostAddress(
  host: string,
  resolve: ResolveHost = resolveHostDns,
  options: { internet?: boolean } = {},
): Promise<{ ok: true; address: string } | { ok: false; reason: "blocked" | "unreachable" }> {
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  const refused = (address: string) => (options.internet ? isBlockedAddress(address) : refusedAddress(address, h));
  const nameRefused = options.internet
    ? loopbackName(h) || h.endsWith(".local") || h.endsWith(".internal")
    : internalNameRefused(h);
  if (nameRefused) return { ok: false, reason: "blocked" };
  if (isIP(h)) return refused(h) ? { ok: false, reason: "blocked" } : { ok: true, address: h };
  if (!HOST_NAME.test(h)) return { ok: false, reason: "blocked" };
  let addresses: string[];
  try {
    addresses = await resolve(h);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  const first = addresses[0];
  if (!first) return { ok: false, reason: "unreachable" };
  if (addresses.some(refused)) return { ok: false, reason: "blocked" };
  return { ok: true, address: first };
}

/** What `fetchPublicJson` hands back: the body and its content type, never a redirect. */
export interface PublicDocument {
  body: Buffer;
  contentType: string | undefined;
}

/**
 * The `lookup` an https request connects through: always the one address checked before. Bun's client asks with
 * `all: true` and sorts what comes back, so that form gets an array; the three-argument form throws
 * "results.sort is not a function" there and fails every fetch.
 */
export function pinnedLookup(address: string, family: number) {
  return (
    _host: string,
    options: { all?: boolean } | undefined,
    callback: (error: Error | null, address: string | { address: string; family: number }[], family?: number) => void,
  ) => {
    if (options?.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

/**
 * GETs a document from a public https address someone else named (an OAuth app's metadata document): every
 * address the name resolves to must be public, the socket connects to one of them (IPv4 first: one address is
 * pinned with no fallback, and a server without IPv6 would hang on an AAAA one), no redirect is followed, and the
 * time and the size are capped. Throws an Error whose message is a short reason.
 */
export async function fetchPublicDocument(
  url: URL,
  options: {
    maxBytes: number;
    timeoutMs: number;
    resolve?: (host: string) => Promise<{ address: string; family: number }[]>;
    /** The `accept` header: JSON unless the caller wants another kind of file (an extension's package). */
    accept?: string;
  },
): Promise<PublicDocument> {
  const { request } = await import("node:https");
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("not_https");
  const host = url.hostname.toLowerCase();
  if (!isPublicHostName(host)) throw new Error("host_forbidden");
  const resolve = options.resolve ?? ((h: string) => lookup(h, { all: true, verbatim: true }));
  const addresses = await resolve(host);
  if (addresses.length === 0 || addresses.some((a) => isBlockedAddress(a.address)))
    throw new Error("address_forbidden");
  const pinned = addresses.find((a) => a.family === 4) ?? (addresses[0] as { address: string; family: number });
  return new Promise<PublicDocument>((resolveDoc, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    const req = request(
      {
        protocol: "https:",
        hostname: host,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        servername: host,
        headers: { accept: options.accept ?? "application/json", "user-agent": "agentes.chat" },
        lookup: pinnedLookup(pinned.address, pinned.family) as never,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          res.resume();
          req.destroy(new Error(status >= 300 && status < 400 ? "redirect_forbidden" : "fetch_failed"));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > options.maxBytes) req.destroy(new Error("too_large"));
          else chunks.push(chunk);
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const type = res.headers["content-type"];
          resolveDoc({ body: Buffer.concat(chunks), contentType: Array.isArray(type) ? type[0] : type });
        });
        res.on("error", fail);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error("timeout")), options.timeoutMs);
    req.on("error", fail);
    req.end();
  });
}

/** Every address a host resolves to, with its family (injected in tests). */
export type ResolveAddresses = (host: string) => Promise<{ address: string; family: number }[]>;

const resolveAddresses: ResolveAddresses = (host) => lookup(host, { all: true, verbatim: true });

/** A request's body as bytes: what the guarded fetch sends (strings, bytes and form parameters). */
function bodyBytes(body: RequestInit["body"]): Uint8Array | null {
  if (body === undefined || body === null) return null;
  if (typeof body === "string") return new TextEncoder().encode(body);
  if (body instanceof URLSearchParams) return new TextEncoder().encode(body.toString());
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  throw new TypeError("This request body isn't supported here");
}

/**
 * A `fetch` for hosts people type (a self-hosted password manager's server, ADR 0144), with `assertPublicHttpsUrl`'s
 * checks made on every request, at connect time: https only, no user or password in the address, no internal name,
 * and every address the host resolves to public (not private, loopback, link-local, metadata, CGNAT or reserved). The
 * socket connects to one of those addresses (IPv4 first, `pinnedLookup`), never to the name resolved again, so a
 * name that changes after the check (DNS rebinding) can't move it. A redirect is never followed: it fails as with
 * `redirect: "error"`, or comes back as the 3xx answer itself with `redirect: "manual"`. A refused address throws
 * `OutboundAddressError`, which callers tell from a network failure (a `TypeError`, as `fetch` throws); `signal`
 * aborts the request. Bodies: strings, bytes and form parameters.
 */
export function publicHttpsFetch(
  options: { resolve?: ResolveAddresses; request?: typeof httpsRequest } & OutboundReach = {},
): typeof fetch {
  const resolve = options.resolve ?? resolveAddresses;
  const checks = reachOf(options);
  const guarded = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    const http = checks.localMcp === true && url.protocol === "http:";
    if ((url.protocol !== "https:" && !http) || url.username || url.password) {
      throw new OutboundAddressError("Only https:// addresses without a user or password");
    }
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (internalNameRefused(host, checks)) throw new OutboundAddressError();
    const refused = (address: string) => refusedAddress(address, host, checks) || (http && !isBlockedAddress(address));
    let pinned: { address: string; family: number };
    const family = isIP(host);
    if (family) {
      if (refused(host)) throw new OutboundAddressError();
      pinned = { address: host, family };
    } else {
      let addresses: { address: string; family: number }[];
      try {
        addresses = await resolve(host);
      } catch {
        throw new TypeError(`Couldn't find ${host}`);
      }
      if (addresses.length === 0) throw new TypeError(`Couldn't find ${host}`);
      if (addresses.some((a) => refused(a.address))) throw new OutboundAddressError();
      pinned = addresses.find((a) => a.family === 4) ?? (addresses[0] as { address: string; family: number });
    }
    const body = bodyBytes(init.body);
    // node:https sends no User-Agent where `fetch` does, and some hosts redirect a request without one to an
    // "unsupported browser" page (Meta's OAuth metadata at www.facebook.com).
    const headers: Record<string, string> = { "user-agent": "agentes.chat" };
    new Headers(init.headers).forEach((value, name) => {
      headers[name] = value;
    });
    if (body) headers["content-length"] = String(body.byteLength);
    const signal = init.signal ?? undefined;
    if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
    const send =
      options.request ??
      (http ? ((await import("node:http")).request as typeof httpsRequest) : (await import("node:https")).request);
    return new Promise<Response>((resolveResponse, reject) => {
      const req = send(
        {
          protocol: http ? "http:" : "https:",
          hostname: host,
          port: url.port || (http ? 80 : 443),
          path: `${url.pathname}${url.search}`,
          method: (init.method ?? "GET").toUpperCase(),
          // The name the certificate is checked against, though the socket goes to the pinned address.
          ...(family || http ? {} : { servername: host }),
          headers,
          lookup: pinnedLookup(pinned.address, pinned.family) as never,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400 && init.redirect !== "manual") {
            res.resume();
            req.destroy();
            reject(new TypeError("A redirect isn't followed for this address"));
            return;
          }
          const out = new Headers();
          for (const [name, value] of Object.entries(res.headers)) {
            if (value === undefined) continue;
            for (const v of Array.isArray(value) ? value : [value]) out.append(name, v);
          }
          // Pulled as the reader reads: a caller that stops reading (a capped body) stops the socket too.
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              res.on("data", (chunk: Buffer) => {
                controller.enqueue(new Uint8Array(chunk));
                if ((controller.desiredSize ?? 0) <= 0) res.pause();
              });
              res.on("end", () => controller.close());
              res.on("error", (error) => controller.error(error));
            },
            pull() {
              res.resume();
            },
            cancel() {
              res.destroy();
            },
          });
          const empty = status === 204 || status === 205 || status === 304;
          resolveResponse(new Response(empty ? null : stream, { status, headers: out }));
        },
      );
      const onAbort = () => req.destroy(signal?.reason ?? new DOMException("The operation was aborted.", "AbortError"));
      signal?.addEventListener("abort", onAbort, { once: true });
      req.on("close", () => signal?.removeEventListener("abort", onAbort));
      req.on("error", (error) =>
        reject(error instanceof DOMException || error?.name === "AbortError" ? error : new TypeError(error.message)),
      );
      req.end(body ?? undefined);
    });
  };
  return guarded as typeof fetch;
}

let privateOutbound = false;

/**
 * Lets addresses a workspace names be fetched with plain `fetch`. Off unless the server turns it on at boot, where
 * its operator lets workspaces reach its own network (`allowsPrivateEndpoints`: self-hosted and closed to sign-up, or
 * `MODEL_ENDPOINTS_PRIVATE=true`).
 */
export function allowPrivateOutbound(on = true) {
  privateOutbound = on;
}

const MAX_OWN_REDIRECTS = 3;

/**
 * The `fetch` for an address a workspace's people, agents or connected servers named (a custom MCP server and its
 * token endpoint, the workspace's own bucket, a page an agent reads), never for one the operator set by env:
 * `publicHttpsFetch`, so the address is checked and pinned at every request, not only when it was saved, unless
 * `allowPrivateOutbound` is on and `allowOutbound` named nothing. `ownRedirects` follows a 307 or 308 that stays on
 * the same origin (a trailing slash, a moved path), each hop checked and pinned again: what the request carries never
 * leaves the host it was meant for.
 */
export function outboundFetch(
  options: { resolveHost?: ResolveHost; ownRedirects?: boolean; request?: typeof httpsRequest } & OutboundReach = {},
): typeof fetch {
  // With an allow-list set, the private addresses it lets through are only safe pinned and checked at connect time
  // (DNS rebinding onto a metadata address), so the plain fetch is never used then. Nor with `publicOnly`, which
  // private mode never widens.
  if (privateOutbound && !allowedHosts.length && !allowedRanges && !options.publicOnly) return fetch;
  const { resolveHost } = options;
  const pinned = publicHttpsFetch({
    request: options.request,
    ...reachOf(options),
    ...(resolveHost
      ? { resolve: async (host) => (await resolveHost(host)).map((address) => ({ address, family: isIP(address) })) }
      : {}),
  });
  if (!options.ownRedirects) return pinned;
  const following = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    let at = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    for (let hop = 0; ; hop++) {
      const res = await pinned(at, { ...init, redirect: "manual" });
      const location = res.headers.get("location");
      if ((res.status !== 307 && res.status !== 308) || !location || hop >= MAX_OWN_REDIRECTS) return res;
      const next = new URL(location, at);
      if (next.origin !== at.origin) return res;
      await res.body?.cancel();
      at = next;
    }
  };
  return following as typeof fetch;
}
