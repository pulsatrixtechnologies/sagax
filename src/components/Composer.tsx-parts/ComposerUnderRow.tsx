// The quiet row under the message box (owner 2026-11-25, M-20261125-071 to
// M-20261125-074, #5372): the plan's ring, at its end, where the person put it
// there. The model chip left it on 2026-11-26 (M-20261126-104): it sits inside
// the box again, just before the voice button (ComposerActionBar.tsx). A
// layout that puts the model under the box (Claude's, D-20261217-024, lot D3b
// of M-20261217-036) gives it `model`, at the row's right end, the context's
// ring beside it (#10385), and `note` at the start: its words stay whole, on
// two lines in a narrow box.
import type { ReactNode } from "react";

export function ComposerUnderRow({ meter, note, model }: {
  /** The plan's ring, at the row's end. */
  meter?: ReactNode;
  /** The layout's one-line note, at the row's start. */
  note?: ReactNode;
  /** The model chip, at the row's end, at every width, and the context's ring beside it. */
  model?: ReactNode;
}) {
  return (
    // its own `composer` container: the meter's figures fold at the box's width
    <div data-composer-under-row="" className="@container/composer relative z-[1] w-full">
      <div className="flex min-h-7 items-center gap-2 px-2 pt-1">
        {note && <span data-composer-note="" className="min-w-0 text-balance pl-1.5 text-[12.5px] leading-[1.3] text-ink-secondary">{note}</span>}
        {meter && <span className="ml-auto flex min-w-0 items-center">{meter}</span>}
        {model && <span data-composer-under-model="" className={meter ? "flex shrink-0 items-center" : "ml-auto flex shrink-0 items-center"}>{model}</span>}
      </div>
    </div>
  );
}
