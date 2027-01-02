import { api, MESSAGE_PAGE_SIZE } from "@/state/store/api";
import { visibleMessages, type Bot, type Message } from "@/state/store/model";
import { t } from "./i18n";

export type TranscriptSource = Pick<Bot, "threadId" | "messages" | "hasMore" | "activeLeafId">;

/** Read older pages without changing the scroll position or loading them into
 * the store. Resolve the branch only after its parents have been collected. */
export async function transcriptHistory(source: TranscriptSource): Promise<Message[]> {
  const pages = [source.messages];
  const seen = new Set<string>();
  let more = source.hasMore;
  while (more) {
    const before = pages.at(-1)?.[0]?.id;
    if (!before || seen.has(before)) throw new Error(t("sideThread.loadFailed"));
    seen.add(before);
    const page = await api<{ messages: Message[]; hasMore: boolean }>(
      `/api/threads/${encodeURIComponent(source.threadId)}/messages?limit=${MESSAGE_PAGE_SIZE}&before=${encodeURIComponent(before)}`,
    );
    if (!page.messages.length || seen.has(page.messages[0].id)) throw new Error(t("sideThread.loadFailed"));
    pages.push(page.messages);
    more = page.hasMore;
  }
  return visibleMessages({ messages: pages.reverse().flat(), activeLeafId: source.activeLeafId });
}
