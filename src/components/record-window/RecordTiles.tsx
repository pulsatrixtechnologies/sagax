// A record window's figures as tiles (M-20261127-140): a word, a number and a
// quiet line under it, each tile a quick filter of the list below (a board's
// Active, Urgent, Unscheduled and Waiting). Shared by every kind that leads
// with its figures (D-20261127-009). A tile is a contrasted surface with no
// border (M-20261127-135); the one chosen carries the focus ring's accent. A
// line's tone is a dot beside the words, the words staying in the secondary
// ink (4.5:1 in every skin).
import { ChevronRight } from "lucide-react";
import { SETTINGS_CARD_SURFACE } from "@/components/SettingsPrimitives";
import type { ReactNode } from "react";
import { PROFILE_CARD_BOX } from "../profile-card";
import { TONE_DOT } from "@/components/RecordCard";
import { cn } from "@/lib/cn";

export interface RecordTile<T extends string> {
  id: T;
  label: string;
  value: ReactNode;
  detail?: string;
  /** A heading with its figure on the right, over a short preview. */
  icon?: ReactNode;
  preview?: ReactNode;
  wide?: boolean;
  tone?: "alert" | "waiting";
}

export function RecordTiles<T extends string>({ tiles, selected, onSelect, label }: {
  tiles: readonly RecordTile<T>[];
  /** the tile whose filter is on */
  selected?: T;
  onSelect?: (id: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("grid min-w-0 gap-3 @min-[48rem]:grid-cols-4", tiles.some((tile) => tile.icon) ? "grid-cols-1 @min-[28rem]:grid-cols-2" : "grid-cols-2")} data-record-tiles="">
      {tiles.map((tile) => {
        const on = tile.id === selected;
        const body = tile.icon ? (
          <>
            <span className="flex w-full items-center gap-2 text-[14px] font-medium text-ink-secondary [&>svg]:shrink-0">
              {tile.icon}
              <span className="min-w-0 [overflow-wrap:anywhere]">{tile.label}</span>
              <span className="ml-auto text-[24px] font-semibold leading-7 tabular-nums text-ink" data-record-tile-value="">{tile.value}</span>
              <ChevronRight size={14} aria-hidden="true" />
            </span>
            {tile.preview}
          </>
        ) : (
          <>
            <span className="text-[13px] leading-[18px] text-ink-secondary">{tile.label}</span>
            <span className="text-[22px] font-semibold leading-7 tabular-nums text-ink" data-record-tile-value="">{tile.value}</span>
            {tile.detail && (
              <span className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[18px] text-ink-secondary">
                {tile.tone && <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[tile.tone])} />}
                <span className="min-w-0 truncate">{tile.detail}</span>
              </span>
            )}
          </>
        );
        const look = cn(
          tile.icon ? `${PROFILE_CARD_BOX} flex flex-col gap-2` : `${SETTINGS_CARD_SURFACE} gap-0.5`,
          "min-w-0 items-start p-3 text-start",
          tile.wide && "@min-[28rem]:col-span-2",
          on && "ring-2 ring-accent/70",
        );
        return onSelect ? (
          <button key={tile.id} type="button" aria-pressed={tile.icon ? undefined : on} className={cn(look, "hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus")} onClick={() => onSelect(tile.id)} data-record-tile={tile.id}>{body}</button>
        ) : (
          <div key={tile.id} className={look} data-record-tile={tile.id}>{body}</div>
        );
      })}
    </div>
  );
}
