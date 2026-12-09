import { useSyncExternalStore } from "react";
import { botOpensTo, type Bot } from "@/state/store";
import type { OpenArtifactDetail } from "./artifact-events";
import type { OpenPage } from "./open-page";

export type LibraryPage = (
  | ({ kind: "page" } & OpenPage)
  | ({ kind: "artifact"; threadId?: string } & OpenArtifactDetail)
  | { kind: "reader"; title: string; path: string }
) & { opener?: HTMLElement | null };

let current: LibraryPage | null = null;
const listeners = new Set<() => void>();

export function setLibraryPage(page: LibraryPage | null): void {
  current = page;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLibraryPage(): LibraryPage | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}

/** The library uses the existing chat destination and only uses a named
 * thread if this viewer's bot knows it. Legacy artifacts may have no thread. */
export function resolveLibraryConversation(page: LibraryPage, bots: readonly Bot[], showThreads: boolean): { botId: string; threadId: string } | null {
  if (page.kind === "reader") return null;
  const bot = bots.find((entry) => entry.id === page.botId && !entry.publicProfile);
  if (!bot?.threadId) return null;
  const thread = page.threadId;
  if (thread && thread !== bot.threadId && thread !== bot.mainThreadId && !bot.tasks?.some((task) => task.threadId === thread)) return null;
  return { botId: bot.id, threadId: showThreads && thread ? thread : botOpensTo(bot, showThreads) };
}
