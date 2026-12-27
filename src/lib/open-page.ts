import { fullPage } from "./focus-pins";
// Opening a published page: the one way (2026-10-28; lot 5 layout 2026-10-31).
//
//   openPage(page)            in its conversation frame, when that
//                             conversation is on screen; else in a window
//                             of its own. ChatView lays the panel beside the
//                             chat on desktop and full screen on a phone
//                             (src/lib/page-chat-layout.ts).
//   openPage(page, "window")  in a window of its own (src/lib/page-windows.ts)
//
// Every place that opens a page calls openPage: the card in the chat, the
// chip over a message, Settings > Pages, the open page's
// « Open in a window ». Both destinations draw the same PageSurface
// (src/components/PageViewer.tsx), so a page looks and closes the same
// everywhere. The desktop app's single frame hook (electron/page-frames.mjs)
// then serves the page in whichever window it lands in.
//
// The panel: one at a time per app window. The conversation stays mounted
// (beside the page on desktop, under it on a phone), so closing the page
// puts the person back exactly where they were. A ChatView says it can host
// the panel for its bot (registerPagePanelHost); without a host on screen,
// asking for the panel would have shown nothing, so the page opens in its own window
// instead. Each page also keeps the place its reader last scrolled to (only
// a number, in memory for this window), so a page the bot changes, or a page
// opened again, is drawn at the same place.
import { useEffect, useSyncExternalStore } from "react";

import { isPageReaderId } from "../../shared/page-catalog";
import { disarmMorph, disarmOtherPages, isOwnAppWindow, morphSession, pageMorphId, pagePanelParts, playMorphClose, playMorphOpen, resetMorph } from "./morph-transition";
import { openPageInOwnWindow } from "./page-windows";
import { SIDE_PANEL_LIBRARY } from "./personalize-preferences";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice } from "./interface-layout";

export interface OpenPage {
  pageId: string;
  /** The conversation the page belongs to: its bot and thread. */
  botId: string;
  threadId: string;
  /** The title known when it was opened (the card's), until the page answers. */
  title: string;
  /** The version to show first; absent: the newest. */
  version?: number;
  /** When it was opened: the bot's line over the composer shows what came after. */
  openedAt?: number;
  /** A Library visit returns to its originating conversation. */
  onReturn?: () => void;
  /** Stable for this opening. A title update keeps it, so a close still matches. */
  openingId?: number;
  /** M-20261216-012, lot L1b: "side" reads the page in the bot's panel,
   * beside the conversation; absent reads it over the conversation, as before. */
  place?: "side";
}

const MAX_PLACES = 200;

let current: OpenPage | null = null;
const listeners = new Set<() => void>();
const places = new Map<string, number>();
/** Each openPagePanel takes a ticket. A later open or a cancel makes the earlier one a no-op. */
let openTicket = 0;
let nextOpening = 1;

function publish(page: OpenPage, openingId: number): void {
  const openedAt = current?.openingId === openingId ? current.openedAt : (page.openedAt ?? Date.now());
  current = { ...page, openingId, openedAt };
  // one reading at a time in the bot's panel (M-20261216-012)
  sideArtifact = null;
  emit();
}

function emit(): void {
  for (const listener of listeners) listener();
}

/** Where a page is asked to open: over its conversation, or in a window of its own. */
export type PageOpenWhere = "panel" | "window";

/** Where a page opens: also "side", the bot's panel beside the conversation
 * (M-20261216-012), when the panel was asked and that panel can read it. */
export type PageOpenWay = PageOpenWhere | "side";

/** Where a page ended up, or null when nothing could open. */
export type PageOpened = PageOpenWay | null;

/** The conversations on screen that can draw the panel: botId -> how many
 * (a bot's conversation and its side panel are two). */
const hosts = new Map<string, number>();

/** A conversation says it draws the page panel for this bot while mounted.
 * Returns the function that takes it back. */
export function registerPagePanelHost(botId: string): () => void {
  hosts.set(botId, (hosts.get(botId) ?? 0) + 1);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const left = (hosts.get(botId) ?? 1) - 1;
    if (left > 0) hosts.set(botId, left);
    else hosts.delete(botId);
  };
}

/** Whether a conversation on screen can draw the panel for this bot. */
export function hasPagePanelHost(botId: string): boolean {
  return (hosts.get(botId) ?? 0) > 0;
}

/** A conversation on screen: it hosts the page panel for its bot. */
export function usePagePanelHost(botId: string, enabled = true): void {
  useEffect(() => (enabled ? registerPagePanelHost(botId) : undefined), [botId, enabled]);
}

/** Holders counted per bot: a conversation and a panel each hold one. */
function holdIn(map: Map<string, number>, botId: string): () => boolean {
  map.set(botId, (map.get(botId) ?? 0) + 1);
  let active = true;
  return () => {
    if (!active) return false;
    active = false;
    const left = (map.get(botId) ?? 1) - 1;
    if (left > 0) map.set(botId, left);
    else map.delete(botId);
    return true;
  };
}

/** M-20261216-012, lots L1b and L1d: who can show a reading in the bot's
 * panel. The bot's main conversation (it opens the panel when it is closed)
 * and the drawn panel itself each hold a side host. */
const sideHosts = new Map<string, number>();
/** The drawn bot panels: the one place a side reading is visible. */
const drawnPanels = new Map<string, number>();

/** The bot's main conversation on screen: its panel can show a reading. */
export function registerSideHost(botId: string): () => void {
  const release = holdIn(sideHosts, botId);
  return () => { release(); };
}

/** The bot's panel is drawn (BotSettingsDialog). When the last one leaves
 * and none came back in the same tick (a remount), its reading closes with
 * it: nothing stays open where nobody sees it. */
export function registerBotPanelHost(botId: string): () => void {
  const releaseSide = holdIn(sideHosts, botId);
  const releasePanel = holdIn(drawnPanels, botId);
  return () => {
    releaseSide();
    if (!releasePanel()) return;
    queueMicrotask(() => { if (!drawnPanels.has(botId)) closeSideReading(botId); });
  };
}

/** Whether the bot's panel is drawn now. */
export function hasBotPanel(botId: string): boolean {
  return drawnPanels.has(botId);
}

/** The one decision (M-20261216-012): a reading goes to the bot's panel only
 * while the switch is on, the window is at least 1024 px wide and a side
 * host of that bot is on screen. */
export function sidePanelReady(botId: string): boolean {
  if (fullPage.get() === "on") return false;
  if (SIDE_PANEL_LIBRARY.choice.get() !== "on") return false;
  // the Dots profile card (lot D5c) is no column to read in: the page keeps its own window
  if (INTERFACE_LAYOUTS[interfaceLayoutChoice.get()].panel === "card") return false;
  if (typeof window === "undefined" || window.innerWidth < 1024) return false;
  return sideHosts.has(botId);
}

/** Which way a page opens, given where it was asked, whether its conversation
 * is on screen and whether the bot's panel can read it. Pure. */
export function pageOpenWay(where: PageOpenWhere, hosted: boolean, side = false, full = false): PageOpenWay {
  if (where !== "panel") return "window";
  if (full && hosted) return "panel";
  if (side) return "side";
  return hosted ? "panel" : "window";
}

/** A claude.ai artifact read live in the bot's panel (M-20261216-012, lot
 * L1d, D-20261216-034). Never in the page reader's place: one reading at a
 * time in the panel, a page or an artifact. */
export interface SideArtifact {
  url: string;
  title: string;
  botId: string;
  threadId: string;
  /** The message it was opened from, when it was. */
  messageId?: string;
  openingId?: number;
  /** What opened it (a Library row): focus goes back there on Back. */
  opener?: HTMLElement | null;
}

let sideArtifact: SideArtifact | null = null;

/** Read a claude.ai artifact in the bot's panel when the side is ready;
 * false: the caller keeps today's path (the browser). */
export function openSideArtifact(artifact: SideArtifact): boolean {
  if (!sidePanelReady(artifact.botId)) return false;
  if (current?.place === "side") current = null;
  openTicket += 1;
  sideArtifact = { ...artifact, openingId: nextOpening++ };
  emit();
  return true;
}

/** Close the artifact read in the panel; with `url`, only that one. */
export function closeSideArtifact(url?: string): void {
  if (!sideArtifact || (url && sideArtifact.url !== url)) return;
  sideArtifact = null;
  emit();
}

/** Close what the bot's panel reads, a page or an artifact. */
export function closeSideReading(botId: string): void {
  if (current?.place === "side" && current.botId === botId) closePagePanel(current.pageId);
  if (sideArtifact?.botId === botId) closeSideArtifact();
}

export function currentSideArtifact(): SideArtifact | null {
  return sideArtifact;
}

export function useSideArtifact(): SideArtifact | null {
  return useSyncExternalStore(subscribe, currentSideArtifact, currentSideArtifact);
}

/**
 * Open a page: over its conversation when asked so and that conversation is
 * on screen, else in a window of its own. Resolves where it opened, or null
 * when nothing could open (no desktop bridge and no window.open).
 */
export async function openPage(page: OpenPage, where: PageOpenWhere = "panel"): Promise<PageOpened> {
  if (!isPageReaderId(page.pageId)) return null;
  const way = pageOpenWay(where, hasPagePanelHost(page.botId), sidePanelReady(page.botId), fullPage.get() === "on");
  if (way === "side") {
    openPagePanel({ ...page, place: "side" });
    return "side";
  }
  if (way === "panel") {
    openPagePanel(page);
    return "panel";
  }
  // The morph is in-app only. The own window fades on its own document.
  disarmMorph(pageMorphId(page.pageId));
  const opened = await openPageInOwnWindow({ id: page.pageId, botId: page.botId, title: page.title });
  return opened ? "window" : null;
}

/** Open a page over its conversation (another open page is replaced).
 * Callers open a page through openPage; this is the panel itself. */
export function openPagePanel(page: OpenPage): void {
  if (!isPageReaderId(page.pageId)) return;
  const id = pageMorphId(page.pageId);
  const session = morphSession(id);
  const ticket = ++openTicket;
  const openingId = nextOpening++;
  const apply = () => {
    if (ticket !== openTicket) return false;
    publish(page, openingId);
    return true;
  };
  // No card was armed (a direct open, a menu): the panel appears as before.
  if (!session) {
    apply();
    return;
  }
  // After the current commit, so a library open from a layout effect still
  // snapshots the row and mounts the panel inside the transition.
  queueMicrotask(() => {
    if (ticket !== openTicket) return;
    const armed = morphSession(id);
    if (!armed) {
      apply();
      return;
    }
    disarmOtherPages(page.pageId);
    playMorphOpen({
      id,
      source: armed.source,
      destination: () => pagePanelParts(page.pageId),
      update: apply,
      inApp: !isOwnAppWindow(),
    });
  });
}

/** Drop a page open that has not published yet (the visit left, or its close ran first). */
export function cancelScheduledPageOpen(): void {
  openTicket += 1;
}

/** The open page was renamed: a message sent from it names the new title. */
export function renameOpenPage(pageId: string, title: string): void {
  if (!current || current.pageId !== pageId || current.title === title) return;
  current = { ...current, title };
  emit();
}

/** Close the open page; with `pageId`, only when that page is the open one. */
export function closePagePanel(pageId?: string): void {
  if (!current || (pageId && current.pageId !== pageId)) return;
  const closingId = current.openingId;
  const closingPageId = current.pageId;
  const id = pageMorphId(closingPageId);
  const session = morphSession(id);
  const apply = () => {
    if (!current || current.openingId !== closingId) return false;
    current = null;
    emit();
    disarmMorph(id);
    return true;
  };
  if (!session) {
    apply();
    return;
  }
  playMorphClose({
    id,
    source: session.source,
    destination: () => pagePanelParts(closingPageId),
    update: apply,
    restoreFocus: session.restoreFocus,
    opener: session.opener,
    inApp: !isOwnAppWindow(),
  });
}

/** The open page, when it belongs to this bot's conversation. Pure. */
export function openPageFor(page: OpenPage | null, botId: string, threadId: string | undefined): OpenPage | null {
  return page && page.botId === botId && (!threadId || page.threadId === threadId) ? page : null;
}

export function currentOpenPage(): OpenPage | null {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOpenPage(): OpenPage | null {
  return useSyncExternalStore(subscribe, currentOpenPage, currentOpenPage);
}

/** Remember how far down a page its reader is. */
export function rememberPagePlace(pageId: string, y: number): void {
  if (!isPageReaderId(pageId) || !Number.isSafeInteger(y) || y < 0) return;
  places.delete(pageId);
  places.set(pageId, y);
  while (places.size > MAX_PLACES) places.delete(places.keys().next().value!);
}

/** Where a page was last read; 0 for a page not read yet. */
export function pagePlace(pageId: string): number {
  return places.get(pageId) ?? 0;
}

/** Tests: nothing open, no place kept, no host on screen. */
export function resetOpenPage(): void {
  current = null;
  places.clear();
  hosts.clear();
  sideHosts.clear();
  drawnPanels.clear();
  sideArtifact = null;
  openTicket += 1;
  resetMorph();
  emit();
}

/** The newest version of a page the conversation names (its cards), so an
 * open page follows the bot's changes. Pure. */
export function latestPageVersionIn(messages: ReadonlyArray<{ pagePublish?: { pageId: string; version: number } }>, pageId: string): number | undefined {
  let latest: number | undefined;
  for (const message of messages) {
    const ref = message.pagePublish;
    if (ref && ref.pageId === pageId && (latest === undefined || ref.version > latest)) latest = ref.version;
  }
  return latest;
}
