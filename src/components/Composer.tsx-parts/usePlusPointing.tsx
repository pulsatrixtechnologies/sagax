// The + menu's way to point at the screen (#9689): the row, with the Quick
// bar's key beside it, only where the desktop app can start pointing. What the
// app holds is read each time the menu opens, so a change of the person's
// shortcuts shows the next time.
import { useState } from "react";
import { SquareDashedMousePointer } from "lucide-react";
import { hotkeyLabel } from "@/lib/floating-bots";
import { t } from "@/lib/i18n";
import { viewerOwnsBot } from "@/lib/primary-bot";
import { viewerActorId } from "@/lib/viewer";
import type { Bot, Group } from "@/state/store";
import { useStoreSelector } from "@/state/store-selector";
import type { PlusMenuItem } from "../ComposerControls";

export const POINT_ROW = "point";

/** `items` with the row after the ways to add a file, and what to call as the menu opens or closes. */
export function usePlusPointing(items: PlusMenuItem[], bot: Bot | undefined, group: Group | undefined) {
  const viewer = useStoreSelector((state) => viewerActorId(state.config));
  const [state, setState] = useState<{ shortcut: string | null } | null>(null);
  // Pointing writes to a bot of the person's own, never to a room.
  const own = !group && bot && viewerOwnsBot(bot, viewer) ? bot.id : undefined;
  const onOpenChange = (open: boolean) => {
    if (open) setState(window.ogb?.quickBar?.pointing?.() ?? null);
  };
  if (!own || !state) return { items, onOpenChange };
  const row: PlusMenuItem = {
    id: POINT_ROW,
    group: "add",
    label: t("quickBar.point"),
    icon: <SquareDashedMousePointer size={16} aria-hidden="true" />,
    ...(state.shortcut ? { hint: hotkeyLabel(state.shortcut, true) } : {}),
    onSelect: () => window.ogb?.quickBar?.point?.(own),
  };
  const after = items.reduce((last, item, index) => (item.id.startsWith("attach") || item.id === "gif" ? index : last), -1);
  return { items: items.toSpliced(after + 1, 0, row), onOpenChange };
}
