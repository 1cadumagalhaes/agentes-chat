import { ATO_ICONS, type AtoIcon } from "./catalog";
import { EXTENSION_ID, isName, LOCALE_TAG, SEMVER } from "./ids";
import { type IssueList, pathOf } from "./issues";
import { checkText, safeUrl } from "./schema";
import { type AtoText, isMessage } from "./text";
import { isSupportedVersion } from "./version";

/**
 * `extension.json`: who made the extension, what it is called, which of its views are pages in the sidebar, and which
 * of its data operations are sensitive. What it may do is never declared here: it is computed from the package's
 * content (`capabilitiesOf` in `bundle.ts`), so a manifest can't claim less than its screens and tools do.
 */
export interface Manifest {
  ato: string;
  id: string;
  version: string;
  name: AtoText;
  description?: AtoText;
  publisher: { name: string; url?: string; email?: string };
  icon?: AtoIcon;
  defaultLocale: string;
  /** Views listed in the sidebar, in order. */
  pages: { view: string; label: AtoText; icon?: AtoIcon }[];
  /** Data operations that always ask: a person confirms, an agent's call waits for approval. `deals.delete`. */
  sensitive: string[];
  homepage?: string;
  license?: string;
}

const FILE = "extension.json";
const KEYS = new Set([
  "ato",
  "id",
  "version",
  "name",
  "description",
  "publisher",
  "icon",
  "defaultLocale",
  "pages",
  "sensitive",
  "homepage",
  "license",
]);

const short = (v: unknown, max: number) => typeof v !== "string" || v.length <= max;

export function parseManifest(raw: unknown, issues: IssueList): Manifest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    issues.add(FILE, "", "ato.bad_manifest", "extension.json must be an object");
    return null;
  }
  const m = raw as Record<string, unknown>;
  for (const k of Object.keys(m)) {
    if (!KEYS.has(k)) issues.add(FILE, k, "ato.unknown_key", `unknown key "${k}"`);
  }
  if (!isSupportedVersion(m.ato)) issues.add(FILE, "ato", "ato.version", "ato names a version this platform reads");
  if (typeof m.id !== "string" || !EXTENSION_ID.test(m.id)) {
    issues.add(FILE, "id", "ato.bad_id", 'id is lowercase words joined by dots: "acme.crm"');
  }
  if (typeof m.version !== "string" || !SEMVER.test(m.version)) {
    issues.add(FILE, "version", "ato.bad_version", 'version is semantic: "1.2.0"');
  }
  checkText(m.name, issues, FILE, "name", true);
  if (!short(m.name, 60)) issues.add(FILE, "name", "ato.too_long", "a name has at most 60 characters");
  checkText(m.description, issues, FILE, "description", false);
  if (!short(m.description, 400)) issues.add(FILE, "description", "ato.too_long", "at most 400 characters");

  const pub = m.publisher as Record<string, unknown> | undefined;
  if (!pub || typeof pub !== "object" || Array.isArray(pub)) {
    issues.add(FILE, "publisher", "ato.required", "publisher is { name, url?, email? }");
  } else {
    for (const k of Object.keys(pub)) {
      if (!["name", "url", "email"].includes(k)) {
        issues.add(FILE, pathOf("publisher", k), "ato.unknown_key", `unknown key "${k}"`);
      }
    }
    if (typeof pub.name !== "string" || !pub.name.trim() || pub.name.length > 80) {
      issues.add(FILE, "publisher.name", "ato.required", "the publisher's name, up to 80 characters");
    }
    if (pub.url !== undefined && (typeof pub.url !== "string" || !safeUrl(pub.url))) {
      issues.add(FILE, "publisher.url", "ato.bad_url", "an http or https address");
    }
    if (pub.email !== undefined && (typeof pub.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pub.email))) {
      issues.add(FILE, "publisher.email", "ato.bad_value", "an email address");
    }
  }
  if (m.icon !== undefined && !(ATO_ICONS as readonly string[]).includes(m.icon as string)) {
    issues.add(FILE, "icon", "ato.unknown_icon", `no icon "${String(m.icon)}"`);
  }
  const defaultLocale = m.defaultLocale ?? "en";
  if (typeof defaultLocale !== "string" || !LOCALE_TAG.test(defaultLocale)) {
    issues.add(FILE, "defaultLocale", "ato.bad_locale", 'a language tag: "en", "pt-BR"');
  }
  const pages: Manifest["pages"] = [];
  if (m.pages !== undefined) {
    if (!Array.isArray(m.pages))
      issues.add(FILE, "pages", "ato.bad_pages", "pages is a list of { view, label, icon? }");
    else {
      m.pages.forEach((p, i) => {
        const path = pathOf("pages", i);
        if (!p || typeof p !== "object" || Array.isArray(p)) {
          issues.add(FILE, path, "ato.bad_page", "a page is { view, label, icon? }");
          return;
        }
        const page = p as Record<string, unknown>;
        for (const k of Object.keys(page)) {
          if (!["view", "label", "icon"].includes(k)) {
            issues.add(FILE, pathOf(path, k), "ato.unknown_key", `unknown key "${k}"`);
          }
        }
        if (!isName(page.view)) issues.add(FILE, pathOf(path, "view"), "ato.bad_name", "the name of one of the views");
        checkText(page.label, issues, FILE, pathOf(path, "label"), true);
        if (page.icon !== undefined && !(ATO_ICONS as readonly string[]).includes(page.icon as string)) {
          issues.add(FILE, pathOf(path, "icon"), "ato.unknown_icon", `no icon "${String(page.icon)}"`);
        }
        pages.push({
          view: String(page.view),
          label: page.label as AtoText,
          ...(page.icon !== undefined ? { icon: page.icon as AtoIcon } : {}),
        });
      });
    }
  }
  const sensitive: string[] = [];
  if (m.sensitive !== undefined) {
    if (!Array.isArray(m.sensitive) || m.sensitive.some((s) => typeof s !== "string")) {
      issues.add(FILE, "sensitive", "ato.bad_value", 'sensitive is a list like ["deals.delete"]');
    } else {
      sensitive.push(...(m.sensitive as string[]));
    }
  }
  if (m.homepage !== undefined && (typeof m.homepage !== "string" || !safeUrl(m.homepage))) {
    issues.add(FILE, "homepage", "ato.bad_url", "an http or https address");
  }
  if (m.license !== undefined && (typeof m.license !== "string" || !/^[A-Za-z0-9.+\- ()]{1,64}$/.test(m.license))) {
    issues.add(FILE, "license", "ato.bad_value", 'a license name: "MIT", "Apache-2.0"');
  }
  const pubOk = pub && typeof pub === "object" && !Array.isArray(pub);
  return {
    ato: String(m.ato),
    id: String(m.id),
    version: String(m.version),
    name: (m.name ?? "") as AtoText,
    ...(m.description !== undefined ? { description: m.description as AtoText } : {}),
    publisher: {
      name: pubOk && typeof pub.name === "string" ? pub.name.trim() : "",
      ...(pubOk && typeof pub.url === "string" ? { url: pub.url } : {}),
      ...(pubOk && typeof pub.email === "string" ? { email: pub.email } : {}),
    },
    ...(m.icon !== undefined ? { icon: m.icon as AtoIcon } : {}),
    defaultLocale: String(defaultLocale),
    pages,
    sensitive,
    ...(typeof m.homepage === "string" ? { homepage: m.homepage } : {}),
    ...(typeof m.license === "string" ? { license: m.license } : {}),
  };
}

/** Message keys a manifest uses (they must exist in the default language). */
export function manifestMessages(m: Manifest): { path: string; key: string }[] {
  const out: { path: string; key: string }[] = [];
  const add = (path: string, t: unknown) => {
    if (isMessage(t)) out.push({ path, key: t.t });
  };
  add("name", m.name);
  add("description", m.description);
  m.pages.forEach((p, i) => {
    add(pathOf(pathOf("pages", i), "label"), p.label);
  });
  return out;
}
