/**
 * Ato's versions (ADR 0275): a date, like the platform's other contracts. A package names the version it was written
 * for (`"ato": "2026-12"` in its manifest and in each view); the apps draw every version they list here, so a package
 * keeps working after a newer one ships. A version is retired only with at least a year's notice.
 */
export const ATO_VERSION = "2026-12";

/** Every version this code reads, newest first. */
export const ATO_VERSIONS: readonly string[] = [ATO_VERSION];

export const isSupportedVersion = (value: unknown): value is string =>
  typeof value === "string" && ATO_VERSIONS.includes(value);
