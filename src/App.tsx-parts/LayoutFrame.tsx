// The frame a layout draws around the main column (src/lib/interface-layout.ts,
// lot D4a of M-20261217-036, #8348). The `rounds` top (Claude Duet) puts its three
// round buttons (RoundsHeader.tsx) over the column and opens the person's
// Primary Bot at launch, Duet's one thread; a `centered` column holds the
// conversation to the width of Duet's, in the middle of the window. Every
// other layout gets the main column back untouched: the default window draws
// exactly as before.
import type { ReactNode } from "react";
import { RoundsHeader } from "@/components/RoundsHeader";
import { cn } from "@/lib/cn";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useOpenPrimaryBotAtLaunch } from "@/lib/primary-bot-launch";

export function LayoutFrame({ botId, botListOpen, onOpenBotList, children }: {
  /** The open conversation's bot (none in a room). */
  botId: string | undefined;
  botListOpen: boolean;
  onOpenBotList: () => void;
  children: ReactNode;
}) {
  const { top, column } = useInterfaceLayout();
  const rounds = top === "rounds";
  useOpenPrimaryBotAtLaunch(rounds);
  if (!rounds && column === "full") return children;
  return (
    <div data-layout-frame="" className="relative flex min-h-0 w-full flex-1 flex-col items-center bg-app">
      {/* the window moves by the whole top row; the rounds sit over the column */}
      {rounds && (
        <div className="window-drag flex w-full shrink-0 justify-center">
          <div className={cn("w-full", column === "centered" && "max-w-[760px]")}>
            <RoundsHeader botId={botId} botListOpen={botListOpen} onOpenBotList={onOpenBotList} />
          </div>
        </div>
      )}
      {/* under the rounds, the title bar's band (Pulsatrix Light's navy strip) is theirs */}
      <div data-layout-column={column} className={cn("relative flex min-h-0 w-full flex-1 flex-col", column === "centered" && "max-w-[760px]", rounds && "[&_.content-topbar-strip]:hidden")}>
        {children}
      </div>
    </div>
  );
}
