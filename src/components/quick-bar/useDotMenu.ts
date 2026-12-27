import { useSyncExternalStore } from "react";
import { viewerActorId } from "@/lib/viewer";
import { isViewersPrimaryBot, viewerOwnsBot } from "@/lib/primary-bot";
import { useStoreSelector } from "@/state/store-selector";
import type { Bot } from "@/state/store";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  return () => window.removeEventListener("storage", refresh);
}

export function useDotMenu() {
  const viewer = useStoreSelector(s => viewerActorId(s.config));
  const key = "sagax.dotMenu." + viewer;
  const raw = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
  }, () => "");
  const owns = (bot: Bot) => !bot.hidden && viewerOwnsBot(bot, viewer);
  const id = useStoreSelector(s => s.bots.find(b => b.id === raw.slice(1) && owns(b))?.id
    ?? s.bots.find(b => !b.hidden && isViewersPrimaryBot(b, viewer))?.id ?? s.bots.find(owns)?.id);
  return {
    id, owns, visible: raw === "+" + id,
    set(botId: string, visible: boolean) {
      localStorage.setItem(key, (visible ? "+" : "-") + botId);
      window.dispatchEvent(new StorageEvent("storage", { key }));
    },
  };
}
