// Server-backed store. The React app holds no transports of its own:
// it dispatches typed commands over HTTP and folds the one SSE event
// stream from the harness server into local state. The reducer stays
// pure; everything async lives in the wrapped dispatch + SSE fold.
//
// Types, pure helpers and the sliced reducer live under ./store/.
// This file re-exports the public API and hosts StoreProvider.

import { resetWritingLive } from "@/lib/writing-live";
import { createPlanReports, PlanReports } from "./plan-reports";
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { forgetConversation, readLastConversation, rememberConversation } from "@/lib/last-conversation";
import { selectionListed } from "@/lib/selection-fallback";
import { hiddenKeySet, readSidebarHidden, useSidebarHidden } from "@/lib/sidebar-hidden";
import { readLastBotSection, rememberBotSection } from "@/lib/last-bot-section";
import { useShowThreads } from "@/lib/thread-preferences";
import { buildUiSnapshot, createUiSnapshotWriter, launchUiSnapshot, UI_SNAPSHOT_PROVISIONAL_MS } from "@/lib/ui-snapshot";
import { releaseWrites } from "@/lib/write-gate";
import { noteBackAtBot, noteLeftBot, readNewChats, setOnScreenBot, writeNewChats } from "@/lib/fresh-topic";
import { openThreadConfidential } from "@/lib/confidential-thread";
import { isEarlierSegment } from "@/lib/single-stream";
import { t, activeLocale } from "@/lib/i18n";
import { createBotPatchQueue } from "./bot-patch-queue";
import { useChatErrorClear } from "./chat-error";
import { migrateInstalledVoiceSettings } from "@/lib/voice-mode/settings";
import { StoreCommandsContext, StoreSourceContext, StreamSourceContext, usePublishedStoreSource, type StoreSource } from "./store-source";
import { ThreadPrefetchContext } from "./thread-prefetch";
import { createThreadPrefetcher, ThreadPageCache } from "@/lib/thread-page-cache";
import { PERSON_THREADS_HEADER, currentTaskBot, threadApprovalModes, visibleMessages, configStatusFromFrame, pinBotThreadAction, openRoutineRun, continueRoutineRunInConversation, routineRunOfThread, visibleNotificationThread, openNotificationTarget, opensBesideStream, sendsToFreshTopic, freshTopicCovers, botOpensTo, awayFromMainThread, openBot, landOnBot, startNewTopic, openBotThread, openThread, threadsReadOnScreen, folderOwnerPath, personThreadKept, peopleDmReadTarget, panelFollowsSelection, openBotCatalog, closeBotCatalog, dataTablesFromResponse, dataSheetFromResponse, initialState, liveCallFromFrame, nextLiveCallLookup, optimisticUserMessage, ApiError, taskPatchFields, type OptionCardData, type SecretRequestCardData, type Message, type GroupDefaultResponder, type Group, type GroupTask, type ModelSelection, type Task, type ThreadOpener, type ThreadCloser, type TaskUsage, type Bot, type BotProject, type ProjectUpdatePatch, type FolderOwnerKind, type GroupTaskUpdatePatch, type TaskUpdatePatch, type ConfigStatus, type ConfigViewer, type ManagedPolicySummary, type BrowserEngineSummary, type BrowserProfile, type ConfigStatusFrame, type EngineInstall, type InstanceInfo, type AchievementsCategory, type ModelVariantSession, type AppState, type BotAnnouncement, type Action, type ThreadTarget, type BotCatalogTarget, type PanelOwner } from "./store/model";
// The GroupTask close fields live in a module augmentation (model-room-task.ts); this import puts it in every reader's program.
import type {} from "./store/model-room-task";
// The Memory record panel's open fields live in a module augmentation (model-memory-record.ts); same loader import.
import type {} from "./store/model-memory-record";
import { reducer } from "./store/reducer";
import { createStoreDispatch } from "./store/create-store-dispatch";
import { useStoreLive } from "./store/use-store-live";
import { botsToLeaveComputerOff } from "@/lib/computer-off-migration";
import { MESSAGE_PAGE_SIZE, api, createBotWithRole, desktopApprovalBridge, persistTaskApproval, persistBotUpdate, requestConfirmedBotDeletion, loadSnapshotBoundary, runtimeFrameAction, type PeripheralSnapshotLoad } from "./store/api";

export type { PeripheralSnapshotLoad };

export type { MausColor } from "@/lib/mascot";
export type { RoutineRunCardData } from "../../shared/routine-run";
export type { AppSettingsSection, BotSettingsSection } from "./settings-section";

export {
  PERSON_THREADS_HEADER,
  currentTaskBot,
  threadApprovalModes,
  visibleMessages,
  configStatusFromFrame,
  pinBotThreadAction,
  openRoutineRun,
  continueRoutineRunInConversation,
  routineRunOfThread,
  visibleNotificationThread,
  openNotificationTarget,
  opensBesideStream,
  sendsToFreshTopic,
  freshTopicCovers,
  botOpensTo,
  awayFromMainThread,
  openBot,
  landOnBot,
  startNewTopic,
  openBotThread,
  openThread,
  threadsReadOnScreen,
  folderOwnerPath,
  personThreadKept,
  peopleDmReadTarget,
  panelFollowsSelection,
  openBotCatalog,
  closeBotCatalog,
  reducer,
  dataTablesFromResponse,
  dataSheetFromResponse,
  initialState,
  liveCallFromFrame,
  nextLiveCallLookup,
  optimisticUserMessage,
  ApiError,
  MESSAGE_PAGE_SIZE,
  api,
  createBotWithRole,
  desktopApprovalBridge,
  persistTaskApproval,
  persistBotUpdate,
  requestConfirmedBotDeletion,
  loadSnapshotBoundary,
  runtimeFrameAction,
};

export type {
  OptionCardData,
  SecretRequestCardData,
  Message,
  GroupDefaultResponder,
  Group,
  GroupTask,
  ModelSelection,
  Task,
  ThreadOpener,
  ThreadCloser,
  TaskUsage,
  Bot,
  BotProject,
  ProjectUpdatePatch,
  FolderOwnerKind,
  GroupTaskUpdatePatch,
  TaskUpdatePatch,
  ConfigStatus,
  ConfigViewer,
  ManagedPolicySummary,
  BrowserEngineSummary,
  BrowserProfile,
  ConfigStatusFrame,
  EngineInstall,
  InstanceInfo,
  AchievementsCategory,
  ModelVariantSession,
  AppState,
  BotAnnouncement,
  Action,
  ThreadTarget,
  BotCatalogTarget,
  PanelOwner,
};


/** Per-frame stream state lives in its OWN context: token frames update only
 * the components that read this hook (the Live call's spoken reply and the
 * floating bots' balloons), while every useStore consumer (sidebar, mascots,
 * pickers, the settled transcript) keeps its render tree untouched during a
 * stream. */
export interface StreamState {
  /** in-flight assistant text per threadId */
  streaming: Record<string, string>;
  /** in-flight extended thinking per threadId (ephemeral) */
  reasoning: Record<string, string>;
}
const EMPTY_STREAM: StreamState = { streaming: {}, reasoning: {} };
/** How long a newer topic must hold before the chat on screen follows it
 * (the follow effect in StoreProvider). */
export const FOLLOW_SETTLE_MS = 600;

type PendingDelta = { text: string; reasoning: string };

/** Stream APIs the SSE fold calls. Owned by StreamRoot so a delta's setState
 * re-renders only the stream's readers, not StoreProvider's tree. */
type StreamApi = {
  clearStream: (threadId: string) => void;
  flushDeltas: () => void;
  resetStreams: () => void;
  deltaBuffer: ReturnType<typeof createStreamDeltaBuffer>;
};

/** Paint once per frame, but keep draining when a hidden tab pauses rAF.
 * Flush pending chunks at 64 Ki UTF-16 characters or a 100ms fallback timer.
 * Accumulated output remains intact and unbounded; this is not a memory cap. */
export function createStreamDeltaBuffer(onFlush: (entries: Array<[string, PendingDelta]>) => void) {
  const buffer = new Map<string, PendingDelta>();
  let frame: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let characters = 0;
  const cancel = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    clearTimeout(timer);
    timer = undefined;
  };
  const flush = () => {
    cancel();
    if (!buffer.size) return;
    const entries = [...buffer];
    buffer.clear();
    characters = 0;
    onFlush(entries);
  };
  /** Drop every pending thread. A non-resumable hydrate must call this so a
   * truncated answer cannot flush after the live map was emptied. */
  const reset = () => {
    cancel();
    buffer.clear();
    characters = 0;
  };
  return {
    push(threadId: string, kind: string, delta: string) {
      if (kind !== "assistant_text" && kind !== "reasoning_text") return;
      const entry = buffer.get(threadId) ?? { text: "", reasoning: "" };
      if (kind === "assistant_text") entry.text += delta;
      else entry.reasoning += delta;
      buffer.set(threadId, entry);
      characters += delta.length;
      if (characters >= 64 * 1024) flush();
      else if (frame === null) {
        frame = requestAnimationFrame(flush);
        timer = setTimeout(flush, 100);
      }
    },
    clear(threadId: string) {
      const entry = buffer.get(threadId);
      if (entry) characters -= entry.text.length + entry.reasoning.length;
      buffer.delete(threadId);
      if (!buffer.size) cancel();
    },
    reset,
    flush,
    dispose: reset,
  };
}

const noStreamSubscribe = () => () => {};
const emptyStream = () => EMPTY_STREAM;

/** The whole stream map: renders on every delta of every thread. A component
 * that draws one thread reads it with useStreamSelector (store-selector.ts).
 * Read from the stream's source, not a context whose value changes per
 * delta: a context change walks the whole tree for its readers twenty
 * times a second while any bot streams (#3624). */
export function useStreaming(): StreamState {
  const source = useContext(StreamSourceContext) as StoreSource<StreamState, unknown> | null;
  return useSyncExternalStore(source?.subscribe ?? noStreamSubscribe, source?.getState ?? emptyStream, source?.getState ?? emptyStream);
}

const noStreamDispatch = () => {};

/** Publishes the stream to its source (a stable context value): useStreaming
 * and selector reads subscribe to it. */
function StreamProviders({ value, children }: { value: StreamState; children?: ReactNode }) {
  const source = usePublishedStoreSource(value, noStreamDispatch);
  return <StreamSourceContext.Provider value={source as never}>{children}</StreamSourceContext.Provider>;
}

/** The in-flight text a gallery or a test draws, without the whole store. */
export function StreamingPreview({ streaming, children }: { streaming: Record<string, string>; children?: ReactNode }) {
  const value = useMemo(() => ({ streaming, reasoning: {} }), [streaming]);
  return <StreamProviders value={value}>{children}</StreamProviders>;
}

const StoreContext = createContext<{
  state: AppState;
  dispatch: React.Dispatch<Action>;
  /** Commit any debounced profile edits before an operation reads the bot. */
  flushBotPatches: (botId: string) => Promise<BotAnnouncement | null>;
  /** Re-fetch engine availability — after an install, without a restart. */
  refreshInstances: (options?: { reportErrors?: boolean }) => Promise<void>;
  /** Explicit provider/network model discovery. */
  refreshModels: (instanceId: string) => Promise<void>;
} | null>(null);

/** Lazy useReducer init: adopt the section this device last viewed once per
 * launch, so a bare open starts there. The exported initialState stays
 * "overview"/false and the reducer never touches localStorage. */
function restoreBotSettingsSection(state: AppState): AppState {
  const section = readLastBotSection();
  // An asked-for New chat outlives a reload (src/lib/fresh-topic.ts).
  const newChats = readNewChats();
  const freshTopic = Object.keys(newChats).length > 0
    ? { ...state.freshTopic, ...Object.fromEntries(Object.entries(newChats).map(([botId, threadId]) => [botId, { threadId, auto: false }])) }
    : state.freshTopic;
  const withHidden = withLaunchSnapshot({ ...state, freshTopic, sidebarHiddenKeys: hiddenKeySet(readSidebarHidden()) });
  return section ? { ...withHidden, botSettingsSection: section, botSettingsSectionStored: true } : withHidden;
}

/** The first state of a launch that has a stored snapshot (main.tsx). */
export function withLaunchSnapshot(state: AppState, snapshot = launchUiSnapshot()): AppState {
  if (!snapshot || state.hydrated) return state;
  return { ...state, provisional: true, bots: snapshot.bots, groups: snapshot.groups, sections: snapshot.sections, selectedId: snapshot.selectedId };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const taskWrites = useRef(new Map<string, { botId: string; updatesDefault: boolean; promise: Promise<BotAnnouncement>; execution: Promise<unknown>; patch: TaskUpdatePatch }>()).current;
  const withTaskWrites = (bot: BotAnnouncement): BotAnnouncement => ({
    ...bot,
    tasks: bot.tasks?.map((task) => ({ ...task, ...taskPatchFields(taskWrites.get(task.threadId)?.patch ?? {}) })),
  });
  const [state, rawDispatch] = useReducer(reducer, initialState, restoreBotSettingsSection);
  const stateRef = useRef(state);
  stateRef.current = state;
  // A stored drawing (src/lib/ui-snapshot.ts): writes go again once the
  // server's own snapshot has replaced it; a launch the server never answers
  // drops it. <html data-provisional> keeps the window from taking input (App).
  useEffect(() => {
    const root = document.documentElement;
    if (state.provisional) {
      root.dataset.provisional = "";
      performance.mark("sagax:provisional", { detail: { selectedId: stateRef.current.selectedId } });
      const timer = setTimeout(() => rawDispatch({ type: "provisionalExpired" }), UI_SNAPSHOT_PROVISIONAL_MS);
      return () => clearTimeout(timer);
    }
    if (root.hasAttribute("data-provisional")) performance.mark("sagax:live", { detail: { selectedId: stateRef.current.selectedId } });
    delete root.dataset.provisional;
    releaseWrites(stateRef.current.bots.map((bot) => bot.id));
    return undefined;
  }, [state.provisional]);
  // The snapshot the next launch draws, from the server's state only.
  const snapshotWriter = useMemo(() => createUiSnapshotWriter(() => buildUiSnapshot(stateRef.current, location.origin)), []);
  useEffect(() => () => snapshotWriter.dispose(), [snapshotWriter]);
  useEffect(() => {
    if (state.hydrated && !state.provisional) snapshotWriter.schedule();
  }, [state.hydrated, state.provisional, state.bots, state.groups, state.sections, state.selectedId, snapshotWriter]);
  useEffect(() => {
    if (state.hydrated && state.config && !state.config.personalSettings) migrateInstalledVoiceSettings(state.config.tts, state.bots);
  }, [state.hydrated, state.config, state.bots]);
  const showThreads = useShowThreads();
  const showThreadsRef = useRef(showThreads);
  showThreadsRef.current = showThreads;
  // Stream state lives in StreamRoot (below): a delta's setState must not
  // re-render StoreProvider, or ChatView / the sidebar / the composer run
  // again on every token even though they do not read the stream.
  const streamApiRef = useRef<StreamApi | null>(null);
  const clearStream = useCallback((threadId: string) => {
    streamApiRef.current?.clearStream(threadId);
  }, []);
  const flushDeltas = useCallback(() => {
    streamApiRef.current?.flushDeltas();
  }, []);
  const resetStreams = useCallback(() => {
    streamApiRef.current?.resetStreams();
  }, []);
  const deltaBuffer = useMemo(() => ({
    push: (threadId: string, kind: string, delta: string) => {
      streamApiRef.current?.deltaBuffer.push(threadId, kind, delta);
    },
    dispose: () => {
      streamApiRef.current?.deltaBuffer.dispose();
    },
  }), []);
  const clearChatError = useCallback(() => {
    rawDispatch({ type: "error", message: null });
  }, []);
  useChatErrorClear(state.error, clearChatError);
  // Every selection path lands on state.selectedId, so one effect is the
  // whole remember; an empty selection must never overwrite it.
  useEffect(() => {
    // A bot's own window (/artifact-window) shows one bot for itself: it
    // never changes the conversation the next launch opens on.
    if (state.selectedId && location.pathname !== "/artifact-window") rememberConversation(state.selectedId);
  }, [state.selectedId]);
  // A remembered conversation that no longer resolves to a listed one
  // (deleted, hidden, closed) is forgotten once the snapshot says nothing
  // is open, so the next launch does not try to resume it.
  useEffect(() => {
    if (!state.hydrated || state.selectedId) return;
    const remembered = readLastConversation();
    if (remembered && !selectionListed(state.bots, state.groups, remembered, state.sidebarHiddenKeys)) forgetConversation();
  }, [state.hydrated, state.selectedId, state.bots, state.groups, state.sidebarHiddenKeys]);
  // The sidebar hidden list lives in a synced preference; the reducer gets
  // it as data so a restored or fallback selection can respect it.
  const sidebarHidden = useSidebarHidden();
  useEffect(() => {
    const keys = hiddenKeySet(sidebarHidden);
    const current = stateRef.current.sidebarHiddenKeys;
    if (keys.size === current.size && [...keys].every((key) => current.has(key))) return;
    rawDispatch({ type: "sidebarHidden", keys });
  }, [sidebarHidden]);
  // Rail clicks, deep links and remembered openings all carry the accordion
  // flag, so only a section actually viewed is written; a bare open that
  // stays collapsed never is.
  useEffect(() => {
    if (state.settingsOpen && state.botSettingsExpandAccordion) rememberBotSection(state.botSettingsSection);
  }, [state.settingsOpen, state.botSettingsExpandAccordion, state.botSettingsSection]);
  const botPatchQueue = useMemo(
    () =>
      createBotPatchQueue<BotAnnouncement>({
        send: (botId, patch, signal, currentBot) =>
          persistBotUpdate(botId, patch, signal, api, desktopApprovalBridge(), currentBot),
        reconcile: async (botId, signal) => {
          const result: { bots: BotAnnouncement[] } = await api(`/api/bots?messages=${MESSAGE_PAGE_SIZE}`, { signal });
          return result.bots.find((candidate) => candidate.id === botId) ?? null;
        },
        onAuthoritative: (bot, optimisticOverlay) => {
          rawDispatch({ type: "botPatched", bot: withTaskWrites({ ...bot, ...optimisticOverlay }) });
        },
        onError: (error) => {
          rawDispatch({ type: "error", message: error.message });
        },
      }),
    [],
  );

  useEffect(() => {
    // StrictMode's dev probe runs this cleanup once against the same memoized
    // queue; revive undoes it so profile saves survive development mounts.
    botPatchQueue.revive();
    return () => botPatchQueue.dispose();
  }, [botPatchQueue]);

  // The last pages of recently seen threads, and the sidebar's read-only
  // prefetch into them (src/lib/thread-page-cache.ts): a switch draws the
  // cached page at once, then takes the page its own request answers.
  const threadPages = useMemo(() => new ThreadPageCache<Message>(), []);
  const threadPrefetch = useMemo(() => createThreadPrefetcher({
    cache: threadPages,
    // GET, a pure read: the switch (POST) is what moves the selection
    fetchPage: async (threadId, signal) => {
      const page = await api<{ messages?: Message[]; hasMore?: boolean; activeLeafId?: string | null }>(
        `/api/threads/${encodeURIComponent(threadId)}/messages?limit=${MESSAGE_PAGE_SIZE}`, { signal });
      return { messages: page.messages ?? [], hasMore: Boolean(page.hasMore), activeLeafId: page.activeLeafId };
    },
  }), [threadPages]);

  const dispatch = useMemo(
    () =>
      createStoreDispatch({
        stateRef,
        rawDispatch,
        botPatchQueue,
        threadPages,
        withTaskWrites,
        showThreadsRef,
        taskWrites,
      }),
    [botPatchQueue],
  );

  // Off left the Computer menu. A bot still saved on Off goes
  // back to Auto once loaded, so its Computer card shows again.
  const computerOffDone = useRef(new Set<string>()).current;
  useEffect(() => {
    // Wait for the viewer too: an organization member moves only their own bots.
    if (!state.hydrated || !state.config) return;
    for (const botId of botsToLeaveComputerOff(state.bots, state.config, computerOffDone)) {
      dispatch({ type: "updateBot", botId, patch: { computer: null } });
    }
  }, [state.hydrated, state.bots, state.config, dispatch, computerOffDone]);

  // The app opens the bot it remembers as that bot's row would (openBot):
  // with threads hidden at its main thread, not at a thread an activity row
  // or a notification left it on, where the person's next words would make
  // that thread theirs and leave their own conversation behind. Once, at the
  // first snapshot. With threads shown the bot stays where it was.
  const launched = useRef(false);
  // A follow waits until the newer topic has held for FOLLOW_SETTLE_MS
  // (2026-11-03): a thread that is the newest plain one for a frame or two
  // (a routine run's task before its tag, a frame racing a switch) made the
  // chat switch to it and back, a flicker on every run.
  const follow = useRef<{ key: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const cancelFollow = () => {
    if (follow.current) clearTimeout(follow.current.timer);
    follow.current = null;
  };
  useEffect(() => cancelFollow, []);
  useEffect(() => {
    if (!state.hydrated) return;
    const bot = state.bots.find((candidate) => candidate.id === state.selectedId);
    const first = !launched.current;
    launched.current = true;
    if (!bot || state.activeView !== "chat") {
      cancelFollow();
      return;
    }
    // With one conversation the thread on screen is always the conversation
    // (shared/single-stream.ts): at launch, after a reconnect that adopted
    // the server's selection, and when another device or a routine started
    // a newer topic, the window follows it (the reference design: one
    // transcript per bot, on every device). Never while a switch is under
    // way. With threads shown the bot stays where it was, once checked.
    const target = botOpensTo(bot, showThreads);
    if (first) {
      cancelFollow();
      // A private (confidential) thread is the person's own, not a visit an
      // activity row or a notification left the bot on: at launch the window
      // keeps it open, even blank, instead of going back to the conversation.
      if (!bot.switchingTo && target !== bot.threadId && !openThreadConfidential(bot)) openBot(dispatch, bot, showThreads);
      // Launching the app is a return too: after the threshold (since the
      // conversation went quiet, or since the app closed) a fresh topic.
      else if (!showThreads) landOnBot(dispatch, bot, bot.threadId, { force: true });
      return;
    }
    if (showThreads || bot.switchingTo || target === bot.threadId) {
      cancelFollow();
      return;
    }
    const key = `${bot.id}\u0000${bot.threadId}\u0000${target}`;
    if (follow.current?.key === key) return;
    cancelFollow();
    follow.current = {
      key,
      timer: setTimeout(() => {
        follow.current = null;
        const now = stateRef.current;
        const live = now.bots.find((candidate) => candidate.id === bot.id);
        if (!live || now.selectedId !== bot.id || now.activeView !== "chat" || live.switchingTo || showThreadsRef.current) return;
        if (botOpensTo(live, false) === target && target !== live.threadId) openBot(dispatch, live, false, { landing: false });
      }, FOLLOW_SETTLE_MS),
    };
  }, [state.hydrated, state.bots, state.selectedId, state.activeView, showThreads, dispatch]);

  // An asked-for New chat is kept on this device (src/lib/fresh-topic.ts)
  // while it still covers the bot's conversation: a newer topic made
  // elsewhere, or a bot gone, lets it go.
  useEffect(() => {
    if (!state.hydrated) return;
    const kept: Record<string, string> = {};
    for (const [botId, draft] of Object.entries(state.freshTopic)) {
      if (draft.auto) continue;
      const bot = state.bots.find((candidate) => candidate.id === botId);
      if (!bot || !bot.tasks?.some((task) => task.threadId === draft.threadId)) continue;
      if (isEarlierSegment(bot.tasks, draft.threadId, bot.threadId)) continue;
      kept[botId] = draft.threadId;
    }
    writeNewChats(kept);
  }, [state.hydrated, state.freshTopic, state.bots]);
  // A New chat kept from before this fix (or whose creation failed) is made
  // on the server once the bots are known, so what arrives lands in it
  // (#2312). One try per bot per launch; the first message retries.
  const freshTopicsTried = useRef(new Set<string>());
  useEffect(() => {
    if (!state.hydrated) return;
    for (const [botId, draft] of Object.entries(state.freshTopic)) {
      if (draft.auto || freshTopicsTried.current.has(botId)) continue;
      const bot = state.bots.find((candidate) => candidate.id === botId);
      if (!bot || !freshTopicCovers(bot, draft.threadId)) continue;
      freshTopicsTried.current.add(botId);
      dispatch({ type: "createFreshTopic", botId });
    }
  }, [state.hydrated, state.freshTopic, state.bots, dispatch]);

  // Fresh topic on return (src/lib/fresh-topic.ts): which bot is on screen,
  // when the person left it (another bot or view, the window hidden, the app
  // closing) and, when the window comes back after the threshold, a fresh
  // topic over the conversation at rest.
  const onScreenId = state.hydrated && state.activeView === "chat" && state.bots.some((bot) => bot.id === state.selectedId) ? state.selectedId : null;
  useEffect(() => {
    if (!onScreenId) return;
    const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";
    if (visible()) {
      setOnScreenBot(onScreenId);
      noteBackAtBot(onScreenId);
    }
    // Hidden or minimized, or another app in front (blur): away. Focus moving
    // into a frame of this page (the built-in browser) is not leaving.
    const onVisibility = (event?: Event) => {
      if (event?.type === "blur" && document.hasFocus()) return;
      if (event?.type === "blur" && document.activeElement instanceof HTMLIFrameElement) return;
      if (!visible() || event?.type === "blur") {
        setOnScreenBot(null);
        noteLeftBot(onScreenId, Date.now());
        return;
      }
      const bot = stateRef.current.bots.find((candidate) => candidate.id === onScreenId);
      if (bot && !showThreads && stateRef.current.freshTopic[onScreenId]?.threadId !== bot.threadId) {
        landOnBot(dispatch, bot, bot.threadId, { force: true });
      }
      setOnScreenBot(onScreenId);
      noteBackAtBot(onScreenId);
    };
    const onPageHide = () => noteLeftBot(onScreenId, Date.now());
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onVisibility);
    window.addEventListener("focus", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onVisibility);
      window.removeEventListener("focus", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      // Another bot, another view: this one is left now, and a fresh topic
      // coming back put there goes (the next return asks the rule again).
      if (visible()) noteLeftBot(onScreenId, Date.now());
      setOnScreenBot(null);
      if (stateRef.current.freshTopic[onScreenId]?.auto) dispatch({ type: "freshTopic", botId: onScreenId, threadId: null });
    };
  }, [onScreenId, showThreads, dispatch]);

  useStoreLive({
    stateRef,
    rawDispatch,
    dispatch,
    clearStream,
    flushDeltas,
    resetStreams,
    deltaBuffer,
    withTaskWrites,
    botPatchQueue,
    showThreadsRef,
  });

  // Re-probe the engines on demand. A CLI installed while the app is running
  // is invisible until something asks again — the setup screens expose this
  // as "Check again" so the user isn't told to restart when a refresh will do.
  const instanceProbe = useRef<Promise<void> | null>(null);
  const refreshInstances = useCallback(async (options?: { reportErrors?: boolean }) => {
    // Focus and an explicit Check again can arrive together. Share the probe,
    // but let the explicit caller display failure without breaking background callers.
    const probe = instanceProbe.current ??= api("/api/instances", { timeoutMs: 120_000 }).then(({ instances }) => {
      // Keep the last usable list if a proxy returns an empty/non-JSON 200.
      if (!Array.isArray(instances)) throw new Error(t("engineSetup.invalidStatus"));
      rawDispatch({ type: "instances", instances });
    });
    try {
      await probe;
    } catch (error) {
      if (options?.reportErrors) throw error;
      // Offline: retain the existing list for background callers.
    } finally {
      if (instanceProbe.current === probe) instanceProbe.current = null;
    }
  }, []);

  const refreshModels = useCallback(async (instanceId: string) => {
    const { instances } = await api(`/api/instances/${encodeURIComponent(instanceId)}/refresh-models`, {
      method: "POST",
    });
    rawDispatch({ type: "instances", instances });
  }, []);

  // Installing a CLI or signing one in happens in a terminal, outside this
  // window — so the moment the user comes back is exactly when our engine
  // snapshot is most likely stale. Re-probe on focus, throttled so that
  // ordinary alt-tabbing doesn't spawn a `--version` call per switch.
  const lastFocusProbe = useRef(0);
  useEffect(() => {
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusProbe.current < 3000) return;
      lastFocusProbe.current = now;
      void refreshInstances();
    };
    window.addEventListener("focus", onFocus);
    const onVisible = () => { if (document.visibilityState === "visible") onFocus(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshInstances]);

  const flushBotPatches = useCallback(
    (botId: string) => botPatchQueue.flush(botId),
    [botPatchQueue],
  );
  const value = useMemo(
    () => ({ state, dispatch, flushBotPatches, refreshInstances, refreshModels }),
    [state, dispatch, flushBotPatches, refreshInstances, refreshModels],
  );
  // The isolated UI preview (scripts/testing/preview-fixture.ts) sets this
  // flag so a harness can open the catalogue. The packaged app never does.
  useEffect(() => {
    const host = window as Window & { __sagaxUiHarness?: boolean; __sagaxDispatch?: typeof dispatch };
    if (!host.__sagaxUiHarness) return;
    host.__sagaxDispatch = dispatch;
    return () => {
      if (host.__sagaxDispatch === dispatch) delete host.__sagaxDispatch;
    };
  }, [dispatch]);
  // Selector reads (store-selector.ts): the same state, for components that
  // render only when the slice they read changes.
  const source = usePublishedStoreSource(state, dispatch);
  const reports = useMemo(createPlanReports, [state.config?.viewer?.principalId]);
  const commands = useMemo(() => ({ flushBotPatches, refreshInstances, refreshModels }), [flushBotPatches, refreshInstances, refreshModels]);
  return (
    <StoreSourceContext.Provider value={source}>
      <StoreCommandsContext.Provider value={commands}>
        <StoreContext.Provider value={value}>
          <ThreadPrefetchContext.Provider value={threadPrefetch}>
            <PlanReports.Provider value={reports}>
              <StreamRoot apiRef={streamApiRef}>{children}</StreamRoot>
            </PlanReports.Provider>
          </ThreadPrefetchContext.Provider>
        </StoreContext.Provider>
      </StoreCommandsContext.Provider>
    </StoreSourceContext.Provider>
  );
}

/** Owns the in-flight stream map and the per-frame delta buffer. Keeping
 * setState here (not in StoreProvider) means a content.delta only re-renders
 * useStreaming consumers — LiveReply, TurnPresence, a floating bot — while
 * ChatView and the rest of the tree keep their last commit. children is the
 * element App passed in; when only this root updates, React reuses that
 * element and skips the non-consumers. */
function StreamRoot({
  apiRef,
  children,
}: {
  apiRef: { current: StreamApi | null };
  children: ReactNode;
}) {
  const [stream, setStream] = useState<StreamState>(EMPTY_STREAM);
  const deltaBuffer = useMemo(() => createStreamDeltaBuffer((entries) => {
    setStream((prev) => {
      const streaming = { ...prev.streaming };
      const reasoning = { ...prev.reasoning };
      for (const [threadId, d] of entries) {
        if (d.text) streaming[threadId] = (streaming[threadId] ?? "") + d.text;
        if (d.reasoning) reasoning[threadId] = (reasoning[threadId] ?? "") + d.reasoning;
      }
      return { streaming, reasoning };
    });
  }), []);
  const flushDeltas = deltaBuffer.flush;
  const clearStream = (threadId: string) => {
    // Drop the thread's un-flushed deltas too: the settled message that
    // triggered this clear already contains them. Without this, the pending
    // rAF re-creates a "ghost" stream holding the tail fragment, and the
    // next block's deltas append onto the duplicated tail instead of
    // starting fresh.
    deltaBuffer.clear(threadId);
    setStream((prev) => {
      if (!(threadId in prev.streaming) && !(threadId in prev.reasoning)) return prev;
      const { [threadId]: _s, ...streaming } = prev.streaming;
      const { [threadId]: _r, ...reasoning } = prev.reasoning;
      return { streaming, reasoning };
    });
  };
  // A non-resumable hello hydrates from REST and never replays the missed
  // turn.completed / final message frames, so any half-written live text must
  // go: otherwise LiveReply keeps the truncated bubble under the settled
  // transcript and the next turn's deltas prepend onto it (#1749).
  const resetStreams = () => {
    deltaBuffer.reset();
    resetWritingLive();
    setStream(EMPTY_STREAM);
  };
  apiRef.current = { clearStream, flushDeltas, resetStreams, deltaBuffer };
  return <StreamProviders value={stream}>{children}</StreamProviders>;
}

/** The store when there is one; null outside a provider (static renders, tests). */
export function useStoreOptional() {
  return useContext(StoreContext);
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore outside provider");
  return ctx;
}

/** Scoped state for an unsaved editor. The parent workspace remains intact. */
export function BotEditorStore({ value, children }: { value: ReturnType<typeof useStore>; children: ReactNode }) {
  // Selector reads inside the editor see its scoped state, not the workspace's.
  const source = usePublishedStoreSource(value.state, value.dispatch);
  const { flushBotPatches, refreshInstances, refreshModels } = value;
  const commands = useMemo(() => ({ flushBotPatches, refreshInstances, refreshModels }), [flushBotPatches, refreshInstances, refreshModels]);
  return (
    <StoreSourceContext.Provider value={source}>
      <StoreCommandsContext.Provider value={commands}>
        <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
      </StoreCommandsContext.Provider>
    </StoreSourceContext.Provider>
  );
}

// Building a formatter costs far more than formatting with one, and every
// row shows a time: build it once per app language (the person's choice in
// Settings, not the system's, #1077).
let timeFormat: { locale: string; format: Intl.DateTimeFormat } | undefined;
function timeFormatter(): Intl.DateTimeFormat {
  const locale = activeLocale();
  if (timeFormat?.locale !== locale) timeFormat = { locale, format: new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }) };
  return timeFormat.format;
}

export function formatTime(at: number) {
  const date = new Date(at);
  // what toLocaleTimeString says, where a formatter would throw
  return Number.isNaN(date.getTime()) ? "Invalid Date" : timeFormatter().format(date);
}

