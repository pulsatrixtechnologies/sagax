// The pinned bots under the layout's `pinnedAs: "rows"` (src/lib/interface-layout.ts,
// the grok layout, lot D6 of M-20261217-036, #8351), as Grok Bot's sidebar draws
// them: the Primary Bot keeps its tile (SidebarPinnedGrid), the other pinned bots
// are rows under the Pinned heading that folds (SidebarPinnedRows, the tight
// list's). Two existing pieces, one bot in each, never both.
import type { ComponentProps, ReactNode } from "react";
import type { Bot } from "@/state/store";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import { SidebarPinnedGrid } from "./SidebarPinnedGrid";
import { SidebarPinnedRows } from "./SidebarTightRow";

export function SidebarPinnedTileRows({ pinnedBots, viewerId, fold, renderBot, ...grid }: ComponentProps<typeof SidebarPinnedGrid> & {
  fold: ComponentProps<typeof SidebarPinnedRows>["fold"];
  renderBot: (bot: Bot) => ReactNode;
}) {
  const tile = pinnedBots.filter((bot) => isViewersPrimaryBot(bot, viewerId));
  return (
    <>
      <SidebarPinnedGrid pinnedBots={tile} viewerId={viewerId} {...grid} />
      <SidebarPinnedRows bots={pinnedBots.filter((bot) => !tile.includes(bot))} fold={fold} renderBot={renderBot} />
    </>
  );
}
