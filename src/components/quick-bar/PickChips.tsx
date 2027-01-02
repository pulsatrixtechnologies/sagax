import { X } from "lucide-react";
import { t } from "@/lib/i18n";
import { pickMessages } from "./pick-messages";
import type { PickChip, PickNote as Note } from "./protocol";

/** What the person picked, inside the bar above its field: each chip names the app it came from and its window, as the message does. */
export function PickChips({ picks, color, windows = true, remove }: { picks: PickChip[]; color: string; /** The window's title shows; off when hidden in Customize (mascotPoint, window). */ windows?: boolean; remove: (id: string) => void }) {
  return <div className="@container flex flex-wrap gap-1.5 px-3 pt-[11px]">
    {picks.map(pick => <span key={pick.id} data-pick-chip
      className="inline-flex h-[30px] max-w-full items-center gap-[7px] rounded-[10px] bg-ink/5 pr-[5px] pl-2.5 text-[13px] whitespace-nowrap"
      style={{ boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 60%, transparent)` }}>
      {pick.icon ? <img className="size-4 shrink-0" src={`data:image/png;base64,${pick.icon}`} alt="" draggable={false} />
        : <span aria-hidden className="grid size-4 shrink-0 place-items-center rounded bg-ink/10 text-[11px] font-semibold">{pick.app.slice(0, 1).toUpperCase()}</span>}
      <span className="min-w-0 max-w-[60cqw] shrink-0 truncate" title={pick.app}>{pick.app}</span>
      {windows && pick.window && <small data-pick-window className="min-w-0 truncate text-[13px] text-ink-secondary" title={pick.window}>· {pick.window}</small>}
      <small className="truncate text-[13px] text-ink-secondary">· {pick.quoted ? <q>{pick.label}</q> : pick.label}</small>
      <button type="button" aria-label={t("quickBar.pick.remove")} title={t("quickBar.pick.remove")} onClick={() => remove(pick.id)}
        className="grid size-5 shrink-0 place-items-center rounded-full text-ink-tertiary hover:bg-ink/10 hover:text-ink"><X size={12} /></button>
    </span>)}
  </div>;
}

/** Why the last pick gave nothing, and how to try again. */
export function PickNote({ note }: { note: Note }) {
  return <div role="alert" data-pick-note className="menu-edge mt-2 rounded-2xl bg-panel p-4 text-sm shadow-xl">{t(pickMessages[note])}</div>;
}
