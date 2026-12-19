import { useEffect, useRef, useState } from "react";
import { useStoreDispatch, useStoreGetter, useStoreSelector, useStreamSelector } from "@/state/store-selector";
import { activeLocale, t } from "@/lib/i18n";
import { viewerActorId } from "@/lib/viewer";
import { botShowsUnread } from "@/lib/bot-unread";
import { brand } from "@/lib/brand";
import { botNameAndTitle } from "@/lib/composer-placeholder";
import { useAppTheme } from "../floating-bots/theme";
import { handleQuickAction, ownBots, quickAnswer } from "./session";
import type { Session } from "./session-state";
import { pickChips } from "./picks";
import { pickTarget } from "./pickTarget";
import { useQuickVoice } from "./useQuickVoice";
import type { QuickAction, QuickMenu } from "./protocol";

export function QuickBarHost({ showThreads }: { showThreads: boolean }) {
  const bridge = window.ogb?.quickBar;
  const get = useStoreGetter();
  const dispatch = useStoreDispatch();
  const [session, setSession] = useState<Session | null>(null);
  const live = useRef(session);
  // Changes each time the bar turns to another conversation, even to one it had before.
  const turn = useRef({ key: "", revision: 0 });
  function publish(next: Session | null) {
    live.current = next;
    setSession(next);
  }
  const viewer = useStoreSelector(s => viewerActorId(s.config));
  const { voice, handle } = useQuickVoice(session?.viewer === viewer ? session : null);
  const voiceHandler = useRef(handle);
  voiceHandler.current = handle;
  const bots = useStoreSelector(s => bridge && session ? s.bots : null);
  const stream = useStreamSelector(s => session ? s.streaming[session.threadId] : undefined);
  const theme = useAppTheme();
  const locale = activeLocale();
  useEffect(() => bridge?.subscribe(function receive(action: QuickAction) {
    const state = get();
    if (action.kind === "voiceHelp" || action.kind === "call" || action.kind === "callText" || action.kind === "dictate") {
      const current = live.current;
      if (!current || current.viewer !== viewerActorId(state.config) || current.botId !== action.botId) return;
      const bot = ownBots(state.bots, current.viewer).find(b => b.id === action.botId);
      if (!bot) return;
      if (action.kind === "callText" && bot.threadId !== current.threadId) publish({ ...current, threadId: bot.threadId });
      voiceHandler.current(action, text => receive({ kind: "send", botId: bot.id, text }),
        () => dispatch({ type: "toggleAppSettings", open: true, section: "providers" }));
      return;
    }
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
    const key = [session.viewer, session.botId, session.threadId].join("\n");
    if (turn.current.key !== key) turn.current = { key, revision: turn.current.revision + 1 };
    bridge?.snapshot({
      bots: mine.map(({ id, name, color, title, mascotLook }) => ({ id, name, color, title, mascotLook })),
      voice, selected: bot.id, locale, app: brand().name, theme,
      answer: quickAnswer(bot, session, stream),
      // The bar writes to the bot's own conversation, never to a room.
      target: pickTarget(session, bots, viewer, location.origin, turn.current.revision, null, showThreads),
      picks: pickChips(session.picks), pickNote: session.note,
    });
  }, [bridge, bots, viewer, session, locale, stream, theme, voice, showThreads]);
  return null;
}

export function useQuickMenu(): QuickMenu | undefined {
  const bridge = window.ogb?.quickBar;
  const viewer = useStoreSelector(s => viewerActorId(s.config));
  const icons = useMenuIcons(Boolean(bridge));
  const roster = useStoreSelector(s => bridge ? JSON.stringify(ownBots(s.bots, viewerActorId(s.config))
    .map(bot => ({ id: bot.id, name: bot.name, label: botNameAndTitle(bot.name, bot.title), unread: botShowsUnread(bot) }))) : "");
  if (!bridge) return;
  const bots: QuickMenu["bots"] = JSON.parse(roster);
  return { scope: viewer, bots: bots.map(bot => ({ ...bot, icon: icons.get(bot.id) })), labels: {
    unavailable: t("quickBar.unavailable"), bar: t("quickBar.name"), app: t("quickBar.open", { app: brand().name }),
    settings: t("settings.title"), quit: t("quickBar.quit", { app: brand().name }),
  } };
}

// Reuse the app icon picker’s offscreen avatar. Unread changes need no redraw.
function useMenuIcons(enabled: boolean) {
  const art = useStoreSelector(s => enabled ? JSON.stringify(ownBots(s.bots, viewerActorId(s.config))
    .map(({ id, name, color, mascotSkin, mascotLook }) => ({ id, name, color, mascotSkin, mascotLook }))) : "");
  const [icons, setIcons] = useState(new Map<string, string>());
  useEffect(() => {
    if (!art) return;
    let cancelled = false;
    async function draw() {
      const { stagedArt } = await import("@/lib/app-icon-apply");
      const result = new Map<string, string>();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 36;
      const context = canvas.getContext("2d");
      if (!context) return;
      for (const bot of JSON.parse(art)) {
        if (cancelled) return;
        const avatar = await stagedArt(bot, 36).catch(() => null);
        if (!avatar) continue;
        context.clearRect(0, 0, 36, 36);
        context.drawImage(avatar.image, 0, 0, 36, 36);
        result.set(bot.id, canvas.toDataURL());
      }
      if (!cancelled) setIcons(result);
    }
    void draw().catch(() => { /* Keep the menu usable by name. */ });
    return () => { cancelled = true; };
  }, [art]);
  return icons;
}
