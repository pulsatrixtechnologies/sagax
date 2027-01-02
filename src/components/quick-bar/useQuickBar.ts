import { useEffect, useRef, useState } from "react";
import { useStoreDispatch, useStoreGetter, useStoreSelector, useStreamSelector } from "@/state/store-selector";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { MASCOT_POINT_IDS, PANEL_BUTTONS } from "@/lib/ui-layout/types";
import { dotPanelChord } from "@/lib/past-chats-chord";
import { useDotMenu } from "./useDotMenu";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { closedActivityLeftover, recentThreadsByDay } from "../SidebarBotActivity";
import { activeLocale, t } from "@/lib/i18n";
import { viewerActorId } from "@/lib/viewer";
import { botShowsUnread, taskHiddenFromSidebar } from "@/lib/bot-unread";
import { brand } from "@/lib/brand";
import { botNameAndTitle } from "@/lib/composer-placeholder";
import { useAppTheme } from "../floating-bots/theme";
import { handleQuickAction, ownBots, quickAnswer } from "./session";
import type { Session } from "./session-state";
import { pickChips } from "./picks";
import { pickTarget } from "./pickTarget";
import { useQuickVoice } from "./useQuickVoice";
import type { QuickAction, QuickMenu } from "./protocol";

function recentChats(bots: Parameters<typeof ownBots>[0]) {
  return recentThreadsByDay(bots, {}).flatMap(day => day.entries).slice(0, 5).flatMap(row =>
    row.kind === "bot" ? [{ botId: row.botId, threadId: row.task.threadId, title: row.task.title ?? "" }] : []);
}

export function QuickBarHost({ showThreads }: { showThreads: boolean }) {
  const bridge = window.ogb?.quickBar;
  const { botPanelButtons: buttons, mascotPoint } = useUiLayout().zones;
  const entry = INTERFACE_LAYOUTS[interfaceLayoutChoice.use()].quickEntry;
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
    const current = live.current;
    if (entry && current && current.viewer === viewerActorId(state.config)) {
      if (current.creating && action.kind !== "close" && action.kind !== "start") return;
      if (action.kind === "choose") {
        const mine = ownBots(state.bots, current.viewer);
        const bot = mine.find(b => b.id === action.botId);
        if (!bot) return;
        const chat = recentChats(mine).find(c => c.botId === bot.id && c.threadId === action.threadId);
        if (action.threadId && !chat) return;
        publish({ viewer: current.viewer, botId: bot.id, threadId: chat?.threadId ?? bot.threadId, entryTitle: chat?.title });
        return;
      }
      if (action.kind === "send" && current.entryTitle === undefined && !current.first) {
        if (current.botId !== action.botId || !action.text?.trim()) return;
        if (!ownBots(state.bots, current.viewer).some(b => b.id === current.botId)) return;
        const pending = { ...current, error: undefined, creating: true };
        publish(pending);
        dispatch({ type: "newTask", botId: current.botId, stream: !showThreads,
          onThreadCreated: bot => {
            const latest = get();
            if (current.viewer !== viewerActorId(latest.config) || bot.id !== current.botId ||
              !ownBots(latest.bots, current.viewer).some(b => b.id === bot.id)) return;
            const sent = handleQuickAction(action, { ...current, threadId: bot.threadId, entryTitle: t("palette.cmd.newConversation") },
              [bot], current.viewer, showThreads, dispatch, (first, error) => {
                if (live.current?.first === first) publish({ ...live.current, error });
              });
            if (live.current === pending) publish(sent);
          },
          onError: () => { if (live.current === pending) publish({ ...current, note: undefined, error: "create" }); },
        });
        return;
      }
    }
    const next = handleQuickAction(action, live.current, state.bots, viewerActorId(state.config), showThreads, dispatch, (first, sendId) => {
      if (live.current?.first === first) publish({ ...live.current, error: sendId });
    });
    publish(next);
  }), [bridge, get, dispatch, showThreads, entry]);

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
      dot: session.dot ? orderedOf(buttons, PANEL_BUTTONS) : undefined,
      pointParts: orderedOf(mascotPoint, MASCOT_POINT_IDS),
      bots: mine.map(({ id, name, color, title, mascotLook }) => ({ id, name, color, title, mascotLook })),
      entry: entry ? { recent: recentChats(mine), current: session.entryTitle, creating: session.creating,
        failed: session.error === "create" } : undefined,
      voice, selected: bot.id, locale, app: brand().name, theme,
      answer: quickAnswer(bot, session, stream),
      // The bar writes to the bot's own conversation, never to a room.
      target: pickTarget(session, bots, viewer, location.origin, turn.current.revision, null, showThreads),
      picks: pickChips(session.picks), pickNote: session.note,
    });
  }, [bridge, bots, viewer, session, locale, stream, theme, voice, showThreads, entry, buttons, mascotPoint]);
  return null;
}

export function useQuickMenu(): QuickMenu | undefined {
  const bridge = window.ogb?.quickBar;
  const viewer = useStoreSelector(s => viewerActorId(s.config));
  const icons = useMenuIcons(Boolean(bridge));
  const menu = useDotMenu();
  const chord = dotPanelChord.use();
  const { quickEntry, id } = INTERFACE_LAYOUTS[interfaceLayoutChoice.use()];
  const roster = useStoreSelector(s => bridge ? JSON.stringify(ownBots(s.bots, viewerActorId(s.config))
    .map(bot => {
      const work = bot.tasks?.length
        // Same verdict as the sidebar: a closed conversation's stale flag is not work.
        ? bot.tasks.filter(task => task.archivedAt === undefined && !taskHiddenFromSidebar(task, bot.id)
          && !closedActivityLeftover(task))
        : [bot];
      return {
        id: bot.id, name: bot.name, label: botNameAndTitle(bot.name, typeof bot.title === "string" ? bot.title : undefined),
        unread: botShowsUnread(bot),
        busy: work.some(item => item.busy), waiting: work.some(item => item.activity === "waiting-on-you"),
      };
    })) : "");
  if (!bridge) return;
  const bots: QuickMenu["bots"] = JSON.parse(roster);
  const dot = id === "dots" && menu.id ? { botId: menu.id, visible: menu.visible, chord } : undefined;
  return { scope: viewer, dot, quickEntry, bots: bots.map(bot => ({ ...bot, icon: icons.get(bot.id) })), labels: {
    unavailable: t("quickBar.unavailable"), bar: t("quickBar.name"), point: t("quickBar.point"), app: t("quickBar.open", { app: brand().name }),
    usage: t("settings.section.usage"), settings: t("settings.title"), quit: t("quickBar.quit", { app: brand().name }),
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
