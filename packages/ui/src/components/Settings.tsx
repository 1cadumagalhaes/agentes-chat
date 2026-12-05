import { type ReactNode, useId } from "react";
import { cx } from "../cx";
import { Icon, type IconName } from "../icons/Icon";
import { InfoHint } from "./InfoHint";

/**
 * Settings in a dialog or a page: sections grouped by space, rows with a control at the end and quiet notes under a
 * list ("Advanced" is the `Disclosure`). One rhythm (8/12/16/24), body 14px, meta 13px, few boxes.
 */

/**
 * A group of settings or content: a title (an ⓘ and an action on its line, optional), then what it holds 12 under it.
 * Sections stand 24 apart, grouped by space alone; `divider` adds a hairline with 16 on each side. Lays out the same in
 * a card, a page or a dialog.
 */
export function Section({
  title,
  info,
  action,
  divider = false,
  className,
  children,
}: {
  title?: ReactNode;
  /** What the section is for, behind an ⓘ beside its title. */
  info?: { name: string; text: ReactNode };
  /** One action at the end of the title's line ("Add", "Edit"). */
  action?: ReactNode;
  divider?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      className={cx("ac-section", divider && "ac-section--divider", className)}
      aria-labelledby={title ? id : undefined}
    >
      {title && (
        <div className="ac-section__head ac-actline">
          <h3 className="ac-section__title ac-hintline" id={id}>
            <span>{title}</span>
            {info && <InfoHint name={info.name}>{info.text}</InfoHint>}
          </h3>
          {action && <span className="ac-section__action ac-acts">{action}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * A quiet line with an icon under a list (an example, a rule that always holds, a count, a lock reason). `action`: its
 * one way out (a button), laid out as an action line: beside the words while they fit on one line, else under them.
 */
export function SettingNote({
  icon,
  quiet,
  live,
  className,
  action,
  children,
}: {
  icon: IconName;
  /** Fainter (a count). */
  quiet?: boolean;
  /** It changes with the choice above (announced politely, fades in). */
  live?: boolean;
  className?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const note = (
    <p
      className={cx("ac-setnote ac-iconline", quiet && "ac-setnote--quiet", live && "ac-setnote--live", className)}
      aria-live={live ? "polite" : undefined}
    >
      <Icon name={icon} size={14} />
      <span>{children}</span>
    </p>
  );
  if (!action) return note;
  return (
    <div className="ac-actline ac-setnote-line">
      {note}
      <span>{action}</span>
    </div>
  );
}

type SettingRowHelp =
  | {
      /** What the setting does, behind an ⓘ beside the title: plain sentences only. */
      hint?: { name: string; text: ReactNode };
      sub?: never;
    }
  | {
      /** A line under the title that must stay in sight (what a choice is): never with a `hint` too. */
      sub: ReactNode;
      hint?: never;
    };

export type SettingRowProps = SettingRowHelp & {
  title: ReactNode;
  /** A face or a maker's logo before the title. Never an icon tile. */
  lead?: ReactNode;
  /** Why the control is off or what it waits on: stays in sight under the title. */
  status?: ReactNode;
  /** The control's id: the title becomes its label. */
  htmlFor?: string;
  /** What opens under the row (a list, a field), at the row's full width from its own start edge. */
  under?: ReactNode;
  className?: string;
  /** The control (a switch, a select) or the row's actions, at its end. */
  children?: ReactNode;
};

/**
 * A setting without a box, the one row of web and desktop settings: an optional face or logo, its title (with an ⓘ, or
 * a line under it), a state line, and its control or actions at the end, centred on each other. Too narrow for both,
 * the end goes under the words on the same side. `under` holds what belongs to the row at its full width.
 */
export function SettingRow({ title, hint, sub, lead, status, htmlFor, under, className, children }: SettingRowProps) {
  const label = htmlFor ? (
    <label className="ac-setrow__title" htmlFor={htmlFor}>
      {title}
    </label>
  ) : (
    <b className="ac-setrow__title">{title}</b>
  );
  return (
    <div className={cx("ac-setrow", lead != null && "ac-setrow--lead", className)}>
      {lead != null && <span className="ac-setrow__lead">{lead}</span>}
      <span className="ac-setrow__text">
        {hint ? (
          // The ⓘ sits outside the <label>: pressing it never reaches the control.
          <span className="ac-hintline">
            {label}
            <InfoHint name={hint.name}>{hint.text}</InfoHint>
          </span>
        ) : (
          label
        )}
        {sub && <small className="ac-setrow__sub">{sub}</small>}
        {status && <small className="ac-setrow__status">{status}</small>}
      </span>
      {children && <span className="ac-setrow__end">{children}</span>}
      {under && <div className="ac-setrow__under">{under}</div>}
    </div>
  );
}
