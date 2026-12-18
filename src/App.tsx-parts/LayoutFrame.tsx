// The frame a layout draws around the main column (src/lib/interface-layout.ts,
// lot D4a of M-20261217-036, #8348). The `rounds` top (Claude Duet) puts its three
// round buttons (RoundsHeader.tsx) over the column and opens the person's
// Primary Bot at launch, Duet's one thread; a `centered` column holds the
// conversation to the width of Duet's, in the middle of the window (a page
// that needs the width, and a split view, keep the whole window). Every
// other layout gets the main column back untouched: the default window draws
// exactly as before.
import { useMemo, useState, type ReactNode } from "react";
import { RoundsHeader } from "@/components/RoundsHeader";
import { RoundsSlotsContext } from "@/components/rounds-slot";
import { cn } from "@/lib/cn";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useOpenPrimaryBotAtLaunch } from "@/lib/primary-bot-launch";
import { isSplit, useSplitLayout } from "@/lib/split-view";

export function LayoutFrame({ botId, botListOpen, onOpenBotList, fullWidth = false, children }: {
  /** The open conversation's bot (none in a room). */
  botId: string | undefined;
  botListOpen: boolean;
  onOpenBotList: () => void;
  /** The main view is a page that needs the window's width, not a conversation. */
  fullWidth?: boolean;
  children: ReactNode;
}) {
  const { top, column: layoutColumn } = useInterfaceLayout();
  const rounds = top === "rounds";
  const split = isSplit(useSplitLayout());
  const column = fullWidth || split ? "full" : layoutColumn;
  const [start, setStart] = useState<HTMLDivElement | null>(null);
  const [end, setEnd] = useState<HTMLDivElement | null>(null);
  const slots = useMemo(() => ({ start, end }), [start, end]);
  useOpenPrimaryBotAtLaunch(rounds);
  if (!rounds && column === "full") return children;
  return (
    <div data-layout-frame="" className="relative flex min-h-0 w-full flex-1 flex-col items-center bg-app">
      {/* the window moves by the whole top row; the rounds sit over the column */}
      {rounds && (
        <div className="window-drag flex w-full shrink-0 justify-center">
          <div className={cn("w-full", layoutColumn === "centered" && "max-w-[760px]")}>
            <RoundsHeader botId={botId} botListOpen={botListOpen} onOpenBotList={onOpenBotList} startRef={setStart} endRef={setEnd} />
          </div>
        </div>
      )}
      {/* under the rounds, the title bar's band (Pulsatrix Light's navy strip) is theirs */}
      <div data-layout-column={column} className={cn("relative flex min-h-0 w-full flex-1 flex-col", column === "centered" && "max-w-[760px]", rounds && "[&_.content-topbar-strip]:hidden")}>
        {/* its free sides hold what the conversation's header bar held */}
        <RoundsSlotsContext value={slots}>{children}</RoundsSlotsContext>
      </div>
    </div>
  );
}
