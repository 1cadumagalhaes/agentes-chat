import { MAIL_BRANDS, type MailChoice, mailChoiceName } from "@agenteschat/client/lib/mail";
import { Icon } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ConnectorIcon } from "@/components/ConnectorIcon";

/** A mailbox's provider by its mark ("other": a plain envelope), apart from the connect flow's code. */
export function MailIcon({ choice, size = "md" }: { choice: MailChoice; size?: "md" | "lg" }) {
  const { t } = useTranslation();
  if (choice === "other") {
    return (
      <span
        className={`connector-icon${size === "lg" ? " connector-icon--lg" : ""} connector-icon--mono`}
        aria-hidden="true"
      >
        <Icon name="mail" />
      </span>
    );
  }
  return <ConnectorIcon def={MAIL_BRANDS[choice] ?? null} label={mailChoiceName(t, choice)} size={size} />;
}
