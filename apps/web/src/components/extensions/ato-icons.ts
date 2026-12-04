import type { AtoIcon } from "@agenteschat/ato";
import type { IconName } from "@agenteschat/ui";

/**
 * The icons a package may name (`ATO_ICONS`, ADR 0275 §4) drawn with ours: an extension looks like the product. A name
 * this build doesn't know (a newer package) is the extension's own mark.
 */
const ICONS: Record<AtoIcon, IconName> = {
  plus: "plus",
  check: "check",
  close: "close",
  edit: "edit",
  trash: "trash",
  search: "search",
  filter: "filter",
  calendar: "calendar",
  clock: "clock",
  person: "person",
  people: "members",
  mail: "mail",
  phone: "phone",
  message: "message",
  send: "send",
  reply: "reply",
  link: "link",
  external: "external",
  copy: "copy",
  refresh: "refresh",
  more: "more",
  star: "star",
  flag: "flag",
  chart: "chart",
  table: "table",
  list: "list",
  board: "board",
  inbox: "inbox",
  bell: "bell",
  file: "file",
  note: "note",
  archive: "archive",
  lock: "lock",
  key: "key",
  bolt: "bolt",
  sparkle: "sparkle",
  info: "info",
  help: "question",
  alert: "alert",
  money: "coin",
  wallet: "wallet",
  globe: "globe",
  home: "home",
  settings: "settings",
  puzzle: "puzzle",
  play: "play",
};

/** An extension's own mark, where it names no icon. */
export const EXTENSION_ICON: IconName = "puzzle";

export function atoIcon(name: string | null | undefined, fallback: IconName = EXTENSION_ICON): IconName {
  return name && Object.hasOwn(ICONS, name) ? ICONS[name as AtoIcon] : fallback;
}
