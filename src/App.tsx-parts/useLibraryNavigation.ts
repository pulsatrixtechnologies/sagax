import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { resolveLibraryConversation, setLibraryPage, useLibraryPage, type LibraryPage } from "@/lib/library-page";
import { cancelScheduledPageOpen, closePagePanel, currentOpenPage, openPagePanel, sidePanelReady, useOpenPage } from "@/lib/open-page";
import { captureTranscriptPosition, restoreTranscriptPosition, type TranscriptPosition } from "@/lib/transcript-position";
import type { AppState } from "@/state/store";
import { useStoreSelector } from "@/state/store-selector";
import type { ShellNavigation } from "./useShellNavigation";

const MAIN_CHAT = '[data-split-workspace=""], [data-split-leaf="main"]';

function mainChat(shell: HTMLElement | null): HTMLElement | null {
  return shell?.querySelector<HTMLElement>(MAIN_CHAT) ?? null;
}

interface LibraryOrigin {
  ownerId: string | undefined;
  threadId: string | undefined;
  view: string;
  focus: HTMLElement | null;
  scroll: TranscriptPosition | undefined;
}

interface LibraryVisit {
  page: LibraryPage;
  origin: LibraryOrigin;
  target: ReturnType<typeof resolveLibraryConversation>;
  /** The panel is on screen and its close is this visit. */
  opened: boolean;
  onReturn: () => void;
  /** The open is armed and has not published. A settings close must not drop it. */
  pending: boolean;
  fallbackAt?: { ownerId: string | undefined; view: string };
  /** M-20261216-012, lot L1b: this bot's own page reads in its panel. */
  side: boolean;
}

type LibraryShell = Pick<ShellNavigation, "dispatch" | "getState" | "showThreads" | "bot" | "group" | "noEngines" | "org" | "localVmWorkspaceBotId"> & {
  state: Pick<AppState, "activeView" | "personaEditor" | "selectedId">;
};

export function useLibraryNavigation(shell: LibraryShell, shellRef: RefObject<HTMLDivElement | null>) {
  const { dispatch, getState, showThreads, state, bot, group, noEngines, org } = shell;
  const botId = bot?.id;
  const groupId = group?.id;
  const botThreadId = bot?.threadId;
  const groupThreadId = group?.threadId;
  const page = useLibraryPage();
  const panel = useOpenPage();
  const switchingTo = useStoreSelector((current) => current.bots.find((entry) => entry.id === botId)?.switchingTo);
  const visit = useRef<LibraryVisit | null>(null);
  const [fallback, setFallback] = useState<LibraryPage | null>(null);
  const [returning, setReturning] = useState<LibraryOrigin | null>(null);

  const close = useCallback((): void => {
    const active = visit.current;
    if (!active) return;
    const wasPending = active.pending;
    visit.current = null;
    if (wasPending) cancelScheduledPageOpen();
    // Clear the library page before the panel. A close that paints now
    // (no view transition) would otherwise see the page still set and open it again.
    setLibraryPage(null);
    setFallback(null);
    if (currentOpenPage()?.onReturn === active.onReturn) closePagePanel();
    const origin = active.origin;
    const current = getState();
    if (origin.view === "chat" && origin.ownerId) {
      const originalBot = current.bots.find((entry) => entry.id === origin.ownerId);
      if (originalBot && origin.threadId !== originalBot.threadId) {
        if (origin.threadId && originalBot.tasks?.some((task) => task.threadId === origin.threadId)) {
          dispatch({ type: "switchTask", botId: originalBot.id, threadId: origin.threadId });
        } else {
          dispatch({ type: "select", id: origin.ownerId });
        }
      } else if (current.selectedId !== origin.ownerId || current.activeView !== "chat") {
        dispatch({ type: "select", id: origin.ownerId });
      }
    }
    setReturning(origin);
  }, [dispatch, getState]);

  useLayoutEffect(() => {
    if (!page) return;
    if (visit.current?.page !== page) {
      if (visit.current?.pending) cancelScheduledPageOpen();
      const current = getState();
      const chat = mainChat(shellRef.current);
      const focus = document.activeElement;
      const origin = visit.current?.origin ?? {
        ownerId: botId ?? groupId,
        threadId: botThreadId ?? groupThreadId,
        view: state.activeView,
        focus: page.opener ?? (focus instanceof HTMLElement ? focus : null),
        scroll: captureTranscriptPosition(chat?.querySelector("[data-transcript-viewport]") ?? null),
      };
      const target = state.activeView !== "chat" || state.personaEditor || shell.localVmWorkspaceBotId || (noEngines && !org)
        ? null : resolveLibraryConversation(page, current.bots, showThreads);
      // a page of another bot keeps today's path (D-20261209-041)
      const side = Boolean(target && target.botId === botId && sidePanelReady(target.botId));
      visit.current = {
        page, origin, target, opened: false, pending: false, side,
        onReturn: () => { if (visit.current?.page === page) close(); },
        ...(!target ? { fallbackAt: { ownerId: botId ?? groupId, view: state.activeView } } : {}),
      };
      setFallback(null);
      setReturning(null);
      if (current.settingsOpen && window.matchMedia("(max-width: 1023px)").matches) {
        dispatch({ type: "toggleSettings", open: false });
      }
      if (current.artifactPanel) dispatch({ type: "openArtifactPanel", panel: null });
      if (!target) {
        closePagePanel();
        setFallback(page);
        return;
      }
      if (target.threadId !== current.bots.find((entry) => entry.id === target.botId)?.threadId) {
        dispatch({ type: "switchTask", botId: target.botId, threadId: target.threadId });
        return;
      }
      if (state.selectedId !== target.botId) {
        dispatch({ type: "select", id: target.botId });
        return;
      }
    }

    const active = visit.current;
    if (!active) return;
    if (active.fallbackAt) {
      if (state.activeView !== active.fallbackAt.view || (botId ?? groupId) !== active.fallbackAt.ownerId) {
        if (active.pending) cancelScheduledPageOpen();
        visit.current = null;
        setLibraryPage(null);
        setFallback(null);
      }
      return;
    }
    const { target } = active;
    if (!target) return;
    // Leaving the target bot, the chat, or the thread (and not while the thread is switching)
    // drops a visit. A missing panel does not, while the open is still pending: a narrow
    // screen closes settings in this effect, and that re-render lands before the page publishes.
    const left = state.selectedId !== target.botId || state.activeView !== "chat" || (botThreadId !== target.threadId && !switchingTo);
    if (panel?.onReturn === active.onReturn) {
      active.pending = false;
      active.opened = true;
    }
    if (active.pending) {
      if (left) {
        cancelScheduledPageOpen();
        visit.current = null;
        setLibraryPage(null);
      }
      return;
    }
    if (active.opened && (left || panel?.onReturn !== active.onReturn)) {
      visit.current = null;
      setLibraryPage(null);
      if (panel?.onReturn === active.onReturn) closePagePanel();
      return;
    }
    if (active.opened || switchingTo === target.threadId || state.selectedId !== target.botId) return;
    if (botThreadId !== target.threadId) {
      active.fallbackAt = { ownerId: botId ?? groupId, view: state.activeView };
      closePagePanel();
      setFallback(page);
      return;
    }
    if (page.kind === "reader") return;
    active.pending = true;
    openPagePanel({
      ...target,
      pageId: page.kind === "page" ? page.pageId : page.artifactId,
      title: page.title,
      onReturn: active.onReturn,
      ...(active.side ? { place: "side" as const } : {}),
    });
  }, [botId, botThreadId, close, dispatch, getState, groupId, groupThreadId, noEngines, org, page, panel, shell.localVmWorkspaceBotId, shellRef, showThreads, state.activeView, state.personaEditor, state.selectedId, switchingTo]);

  useLayoutEffect(() => {
    if (!returning || switchingTo || (returning.view === "chat" && returning.ownerId && state.selectedId !== returning.ownerId && botId !== returning.ownerId && groupId !== returning.ownerId)) return;
    let focusFrame = 0;
    const frame = requestAnimationFrame(() => {
      const chat = mainChat(shellRef.current);
      if (returning.scroll) restoreTranscriptPosition(chat?.querySelector("[data-transcript-viewport]") ?? null, returning.scroll);
      focusFrame = requestAnimationFrame(() => {
        const previous = returning.focus;
        const focus = previous?.isConnected && !previous.closest("[inert]") && (previous.checkVisibility?.() ?? true)
          ? previous : chat?.querySelector<HTMLElement>("[data-chat-pill], [data-composer-dock] textarea");
        focus?.focus({ preventScroll: true });
        setReturning(null);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(focusFrame);
    };
  }, [botId, groupId, returning, shellRef, state.selectedId, switchingTo]);

  return { fallback, close };
}
