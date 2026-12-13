// The sidebar foot's round button (the reference design's foot, #4093): a
// 36px circle on the wide foot, a bare glyph on the rail (M-20261130-140).
// Connect apps and the Inbox bell are this one button, never two styles.
// `data-open` (the bell while its tray is open) holds the hovered look.
import type { ButtonHTMLAttributes } from "react";

const FOOT_ROUND = "relative flex size-9 shrink-0 items-center justify-center rounded-full bg-sidebar-card text-sidebar-ink-secondary outline-none transition-colors hover:bg-sidebar-elevated-hover hover:text-sidebar-ink focus-visible:ring-2 focus-visible:ring-focus data-[open]:bg-sidebar-elevated-hover data-[open]:text-sidebar-ink";
const FOOT_RAIL_BARE = "relative flex size-9 shrink-0 items-center justify-center rounded-md text-sidebar-ink-secondary outline-none transition-colors hover:text-sidebar-ink focus-visible:ring-2 focus-visible:ring-focus data-[open]:text-sidebar-ink";

export function FootRoundButton({ bare = false, children, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "type"> & { bare?: boolean }) {
  return (
    <button type="button" data-sidebar-rail-bare={bare ? "" : undefined} {...rest} className={bare ? FOOT_RAIL_BARE : FOOT_ROUND}>
      {children}
    </button>
  );
}
