// The page open in the in-app browser. The panel publishes it. The composer
// reads it. Nothing is attached until the person chooses, and the choice never
// copies the page into the written question.
import { useSyncExternalStore } from "react";

import { BROWSER_PAGE_LIMITS } from "../../shared/attached-browser-page.ts";

export interface OpenBrowserPage {
  url: string;
  title: string;
}

/** An address the in-app browser can attach. A file or other scheme cannot. */
export function isWebPage(url: string): boolean {
  try { return ["http:", "https:"].includes(new URL(url).protocol); } catch { return false; }
}

let open: OpenBrowserPage | null = null;
let chosen: OpenBrowserPage | null = null;
let snap: { open: OpenBrowserPage | null; chosen: OpenBrowserPage | null } = { open, chosen };
const listeners = new Set<() => void>();

function emit(): void {
  snap = { open, chosen };
  for (const listener of listeners) listener();
}

function snapshot(): { open: OpenBrowserPage | null; chosen: OpenBrowserPage | null } {
  return snap;
}

export function publishOpenBrowserPage(page: OpenBrowserPage | null): void {
  const next = page && isWebPage(page.url) && page.url.length <= BROWSER_PAGE_LIMITS.url
    ? { url: page.url, title: (page.title || page.url).slice(0, BROWSER_PAGE_LIMITS.title) }
    : null;
  const sameOpen = open?.url === next?.url && open?.title === next?.title;
  open = next;
  let nextChosen = chosen;
  if (chosen) nextChosen = next && chosen.url === next.url ? { url: next.url, title: next.title } : null;
  const sameChosen = chosen?.url === nextChosen?.url && chosen?.title === nextChosen?.title;
  chosen = nextChosen;
  if (!sameOpen || !sameChosen) emit();
}

/** The person asked to attach the page that is open now. */
export function chooseOpenBrowserPage(): void {
  if (!open) return;
  chosen = { url: open.url, title: open.title };
  emit();
}

export function clearChosenBrowserPage(): void {
  if (!chosen) return;
  chosen = null;
  emit();
}

export function readChosenBrowserPage(): OpenBrowserPage | null {
  return chosen ? { url: chosen.url, title: chosen.title } : null;
}

export function subscribeOpenBrowserPage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOpenBrowserPage(): { open: OpenBrowserPage | null; chosen: OpenBrowserPage | null } {
  return useSyncExternalStore(subscribeOpenBrowserPage, snapshot, snapshot);
}

/** Nothing is attached unless the person chose, and a non-web page never is. */
export function chosenBrowserAttachment(current: OpenBrowserPage | null, picked: boolean): OpenBrowserPage | null {
  if (!picked || !current || !isWebPage(current.url)) return null;
  if (current.url.length > BROWSER_PAGE_LIMITS.url || current.title.length > BROWSER_PAGE_LIMITS.title) return null;
  return { url: current.url, title: current.title };
}

/** The written question stays the person's words. The page rides beside them. */
export function questionKeepsItsWords(text: string, page: OpenBrowserPage | null): { text: string; browserPage?: OpenBrowserPage } {
  if (!page) return { text };
  return { text, browserPage: { url: page.url, title: page.title } };
}
