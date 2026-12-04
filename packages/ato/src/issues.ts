/**
 * What reading a package found wrong, each with where (a file and a JSON path) so its author can fix it. Validation
 * never stops at the first problem: a package is refused with all of them at once (up to `MAX_ISSUES`).
 */
export interface Issue {
  /** The package file: `extension.json`, `views/pipeline.json`, `data/schema.json`, `locales/en.json`. */
  file: string;
  /** JSON path inside it: `root.children[1].card[0].value`; empty for the file itself. */
  path: string;
  /** A stable code (`ato.unknown_component`), for tools and for the apps' own words. */
  code: string;
  /** English, for the package's author. */
  message: string;
}

export const MAX_ISSUES = 200;

/** Collects issues for one file at a time; `child` builds nested paths. */
export class IssueList {
  readonly items: Issue[] = [];

  add(file: string, path: string, code: string, message: string) {
    if (this.items.length < MAX_ISSUES) this.items.push({ file, path, code, message });
  }

  get ok() {
    return this.items.length === 0;
  }

  get full() {
    return this.items.length >= MAX_ISSUES;
  }
}

/** `a.b`, `a[2]`: the path of a property or an index under `base`. */
export function pathOf(base: string, key: string | number) {
  if (typeof key === "number") return `${base}[${key}]`;
  return base ? `${base}.${key}` : key;
}

/** One issue as a line: `views/deal.json root.children[0]: …`. */
export const issueLine = (issue: Issue) =>
  `${issue.file}${issue.path ? ` ${issue.path}` : ""}: ${issue.message} (${issue.code})`;
