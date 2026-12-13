import { useEffect, useRef, useState } from "react";
import { useStoreDispatch, useStoreGetter, useStoreSelector, useStreamSelector } from "@/state/store-selector";
import { activeLocale, t } from "@/lib/i18n";
import { viewerActorId } from "@/lib/viewer";
import { brand } from "@/lib/brand";
import { useAppTheme } from "../floating-bots/theme";
import { handleQuickAction, ownBots, quickAnswer, type Session } from "./session";
import type { QuickMenu } from "./protocol";

export function QuickBarHost({ showThreads }: { showThreads: boolean }) {
  const bridge = window.ogb?.quickBar;
  const get = useStoreGetter();
  const dispatch = useStoreDispatch();
  const [session, setSession] = useState<Session | null>(null);
  const live = useRef(session);
  function publish(next: Session | null) {
    live.current = next;
    setSession(next);
  }
  const viewer = useStoreSelector(s => viewerActorId(s.config));
  const bots = useStoreSelector(s => bridge && session ? s.bots : null);
  const stream = useStreamSelector(s => session ? s.streaming[session.threadId] : undefined);
  const theme = useAppTheme();
  const locale = activeLocale();
  useEffect(() => bridge?.subscribe(action => {
    const state = get();
    const next = handleQuickAction(action, live.current, state.bots, viewerActorId(state.config), showThreads, dispatch, (first, sendId) => {
      if (live.current?.first === first) publish({ ...live.current, error: sendId });
    });
    publish(next);
  }), [bridge, get, dispatch, showThreads]);

  useEffect(() => {
    if (!session || !bots || viewer !== session.viewer) return;
    const mine = ownBots(bots, viewer);
    const bot = mine.find(b => b.id === session.botId);
    if (!bot) {
      bridge?.snapshot(null);
      return;
    }
    // A first send can create the fresh topic the person asked for.
    if (bot.threadId !== session.threadId && session.first && bot.messages.some(m => m.sendId === session.first)) {
      publish({ ...session, threadId: bot.threadId });
      return;
    }
    bridge?.snapshot({
      bots: mine.map(({ id, name, color, title, mascotLook }) => ({ id, name, color, title, mascotLook })),
      selected: bot.id, locale, app: brand().name, theme,
      answer: quickAnswer(bot, session, stream),
    });
  }, [bridge, bots, viewer, session, locale, stream, theme]);
  return null;
}

export function useQuickMenu(): QuickMenu | undefined {
  const bridge = window.ogb?.quickBar;
  const viewer = useStoreSelector(s => viewerActorId(s.config));
  const roster = useStoreSelector(s => bridge ? JSON.stringify(ownBots(s.bots, viewerActorId(s.config))
    .map(({ id, name }) => ({ id, name }))) : "");
  if (!bridge) return;
  return { scope: viewer, bots: JSON.parse(roster), labels: {
    bar: t("quickBar.name"), app: t("quickBar.open", { app: brand().name }),
    usage: t("settings.section.usage"), settings: t("settings.title"), quit: t("quickBar.quit"),
  } };
}
