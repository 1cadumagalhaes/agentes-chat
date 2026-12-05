import type { ReactNode } from "react";
import { cx } from "../cx";
import { Icon } from "../icons/Icon";
import { Button } from "./Button";

/**
 * The one fold ("Advanced", "Details"): what most people never need, behind one line as tall as a settings row that
 * opens it in place. Closed by default, every time. A native `<details>`: the keyboard, screen readers and find-in-page
 * work as they do on any page. `reset` puts "Back to defaults" inside it, under what it holds. `onOpenChange` for a
 * caller that shows more while it is open (an account's bars split by agent).
 */
export function Disclosure({
  summary,
  children,
  defaultOpen = false,
  onOpenChange,
  reset,
  className,
}: {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** "Back to defaults" for what it holds. */
  reset?: { label: string; onReset: () => void; disabled?: boolean };
  className?: string;
}) {
  return (
    <details
      className={cx("ac-disclosure", className)}
      open={defaultOpen || undefined}
      onToggle={(e) => onOpenChange?.(e.currentTarget.open)}
    >
      <summary className="ac-disclosure__summary">
        <span>{summary}</span>
        <Icon name="chevronRight" size={16} className="ac-disclosure__chevron" />
      </summary>
      <div className="ac-disclosure__body">
        {children}
        {reset && (
          <span className="ac-disclosure__reset">
            <Button variant="link" disabled={reset.disabled} onClick={reset.onReset}>
              {reset.label}
            </Button>
          </span>
        )}
      </div>
    </details>
  );
}
