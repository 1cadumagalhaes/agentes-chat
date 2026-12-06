import type { HTMLAttributes } from "react";
import { cx } from "../cx";

/** A step of the spacing scale (`--space-N`), or the form's rhythm: fields apart (`form`), a label from its control (`field`). */
export type LayoutGap = 1 | 2 | 3 | 4 | 6 | 8 | "form" | "field";

interface PieceProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "section" | "header" | "footer" | "nav" | "ul" | "ol" | "li" | "form" | "span";
}

/**
 * Children one under another, `gap` apart. Like `Row` and `Fill`, it places its children and draws nothing: no
 * margin, padding or colour, so a screen never needs to restyle it, and a kit part inside keeps its own look.
 */
export function Stack({
  as: Tag = "div",
  gap = 3,
  align,
  className,
  ...rest
}: PieceProps & { gap?: LayoutGap; align?: "start" | "center" | "end" | "stretch" }) {
  return (
    <Tag className={cx("ac-lay-stack", `ac-lay--gap-${gap}`, align && `ac-lay--align-${align}`, className)} {...rest} />
  );
}

/** Children side by side, centred on one line. `wrap` lets them flow onto more lines (a cluster), `rowGap` apart. */
export function Row({
  as: Tag = "div",
  gap = 3,
  align = "center",
  justify,
  wrap,
  rowGap,
  className,
  ...rest
}: PieceProps & {
  gap?: LayoutGap;
  align?: "center" | "start" | "baseline" | "end";
  justify?: "start" | "between" | "end";
  wrap?: boolean;
  rowGap?: LayoutGap;
}) {
  return (
    <Tag
      className={cx(
        "ac-lay-row",
        `ac-lay--gap-${gap}`,
        `ac-lay--align-${align}`,
        justify && `ac-lay--justify-${justify}`,
        wrap && "ac-lay--wrap",
        wrap && rowGap !== undefined && `ac-lay--rowgap-${rowGap}`,
        className,
      )}
      {...rest}
    />
  );
}

/** The child of a `Row` that takes the room left; whatever follows it sits at the row's end. */
export function Fill({ as: Tag = "div", className, ...rest }: PieceProps) {
  return <Tag className={cx("ac-lay-fill", className)} {...rest} />;
}
