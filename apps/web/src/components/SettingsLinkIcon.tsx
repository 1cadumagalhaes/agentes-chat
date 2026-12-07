import { Icon, type IconName } from "@agenteschat/ui";

/** A settings list link's glyph (`.settings__link`): muted, in ink on the page shown. */
export function SettingsLinkIcon({ name, current = false }: { name: IconName; current?: boolean }) {
  return <Icon name={name} size={18} tone={current ? "ink" : "muted"} />;
}
