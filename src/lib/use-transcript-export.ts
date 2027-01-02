import { useCallback, useRef, useSyncExternalStore } from "react";
import {
  copyTranscriptToClipboard, downloadMarkdownTranscript, formatTranscriptMarkdown,
  slugifyTranscriptFilename, type ExportTranscriptOptions,
} from "./export-transcript";
import { transcriptHistory, type TranscriptSource } from "./transcript-history";
import { t } from "./i18n";

type Status = "loading" | "failed" | "copied" | "copyFailed" | null;
type Progress = { status: Status; listeners: Set<() => void> };

// Header, bot panel and split views can all show the same thread.
const threads = new Map<string, Progress>();

function publish(progress: Progress, status: Status) {
  progress.status = status;
  for (const notify of progress.listeners) notify();
  // Finished while nobody looked: nothing to tell. A failure stays, to be said on the way back.
  if (status === null && !progress.listeners.size) for (const [key, kept] of threads) if (kept === progress) threads.delete(key);
}

// WebKit requires the write itself during the press. The blob can arrive
// later. A rejected history read must never write an incomplete transcript.
function beginWebKitCopy(text: Promise<string>): Promise<boolean> | undefined {
  if (typeof navigator === "undefined" || !/AppleWebKit\/.*(?:Safari|Mobile)\//.test(navigator.userAgent)
    || /Chrom(?:e|ium)\//.test(navigator.userAgent) || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") return;
  const data = text.then(value => new Blob([value], { type: "text/plain" }));
  // A synchronous refusal can leave the browser without a consumer.
  void data.catch(() => {});
  try {
    return navigator.clipboard.write([new ClipboardItem({ "text/plain": data })]).then(() => true, () => false);
  } catch {
    return Promise.resolve(false);
  }
}

export function useTranscriptExport(source: TranscriptSource | undefined, options: ExportTranscriptOptions, close: () => void) {
  const key = source?.threadId ?? options.title;
  const active = useRef<Progress | null>(null);
  const subscribe = useCallback((notify: () => void) => {
    const progress = threads.get(key) ?? { status: null, listeners: new Set<() => void>() };
    active.current = progress;
    threads.set(key, progress);
    progress.listeners.add(notify);
    return () => {
      active.current = null;
      progress.listeners.delete(notify);
      // a read that still runs is found again when the person comes back
      if (!progress.listeners.size && progress.status !== "loading") threads.delete(key);
    };
  }, [key]);
  const status = useSyncExternalStore(subscribe, () => threads.get(key)?.status ?? null, () => null);

  const exportMarkdown = async (download: boolean) => {
    const progress = threads.get(key);
    if (!progress || progress.status === "loading" || !options.messages.length) return;
    let markdown: string;
    let write: Promise<boolean> | undefined;
    if (source?.hasMore) {
      publish(progress, "loading");
      try {
        const text = transcriptHistory(source).then(messages => formatTranscriptMarkdown({ ...options, messages }));
        if (!download) write = beginWebKitCopy(text);
        markdown = await text;
      } catch {
        publish(progress, "failed");
        return;
      }
    } else {
      markdown = formatTranscriptMarkdown(options);
    }
    if (download) {
      downloadMarkdownTranscript(slugifyTranscriptFilename(options.title), markdown);
      publish(progress, null);
      if (active.current === progress) close();
      return;
    }
    const copied = await (write ?? copyTranscriptToClipboard(markdown));
    publish(progress, copied ? "copied" : "copyFailed");
    if (copied) window.setTimeout(() => {
      if (progress.status === "copied") publish(progress, null);
    }, 2_000);
  };

  const notice = status === "loading" ? t("botPanel.loading") : status === "failed" ? t("sideThread.loadFailed")
    : status === "copyFailed" ? t("chat.export.copyFailed") : null;
  return { copied: status === "copied", notice, exportMarkdown };
}
