// A page that refreshes itself, open in the page reader like any page
// (D-20261211-001): one place for every page. Its person's reader holds the
// watch lease while it is on screen (the source re-runs on its interval,
// server/pages/page-source-refresh.ts), shows its refresh state and Refresh
// now, and hands the page its new data in place: when the app's live stream
// says the page has new data (page.changed, shared/page-changed.ts) or its
// refresh state changed, the reader reads it with its person's own rights
// and posts it to the page's wrapper, which relays it to the page's frame
// (sagax-artifact-data, WRAPPER_DATA_RELAY_SOURCE). The frame is never drawn
// again for new data. Any other page: nothing here.
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { fetchArtifact, refreshArtifact, useArtifactsChanged, useArtifactWatch } from "@/lib/artifacts";
import { ARTIFACT_DATA_MESSAGE, summarizeArtifact, type Artifact, type ArtifactSummary } from "../../shared/artifacts";
import type { PublishedPageSummary } from "../../shared/published-pages";
import { ArtifactStatusLine } from "./artifacts/ArtifactsSection";

export interface PageSource {
  /** Its source, interval and refresh state. */
  summary: ArtifactSummary;
  refreshing: boolean;
  /** Refresh now: run its source at once (its person's route). */
  refresh(): void;
  /** The page has new data (page.changed): read it and hand it to the page. */
  dataChanged(): void;
}

/** Hand the page's wrapper the new data, which it relays to the page's
 * frame. The wrapper and the frame have their own origins, hence "*"; the
 * message carries only the source's stored JSON. */
export function postSourceData(wrapper: Pick<Window, "postMessage"> | null | undefined, data: Artifact["data"]): boolean {
  if (!wrapper || !data) return false;
  wrapper.postMessage({ type: ARTIFACT_DATA_MESSAGE, data: data.value, at: data.at }, "*");
  return true;
}

/** The page's own source, when it refreshes itself; null for any other page. */
export function usePageSource(page: PublishedPageSummary | null, wrapper: () => HTMLIFrameElement | null): PageSource | null {
  const own = page?.artifact ?? null;
  const id = own ? page!.id : null;
  const botId = page?.botId ?? "";
  // it refreshes while it is on screen, as its side panel did
  useArtifactWatch(own?.source ? id : null);
  const [summary, setSummary] = useState<ArtifactSummary | null>(own);
  const [refreshing, setRefreshing] = useState(false);
  // the data the frame has: what it was drawn with, then what it was handed
  const handed = useRef<number | null>(own?.dataAt ?? null);
  const asked = useRef(0);
  useEffect(() => {
    setSummary(own);
    handed.current = own?.dataAt ?? null;
    // a new page, not a new answer for the same one
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const take = useCallback((next: Artifact) => {
    setSummary(summarizeArtifact(next));
    if (next.data && next.data.at !== handed.current && postSourceData(wrapper()?.contentWindow, next.data)) handed.current = next.data.at;
  }, [wrapper]);
  const read = useCallback(() => {
    if (!id) return;
    const ticket = ++asked.current;
    void fetchArtifact(botId, id).then((next) => { if (ticket === asked.current) take(next); }).catch(() => { /* the page keeps what it shows */ });
  }, [botId, id, take]);
  // a failed run or a pause changes its state, not its data: read again too
  useArtifactsChanged((detail) => {
    if (id && (!detail.artifactId || detail.artifactId === id)) read();
  }, botId || undefined);
  const refresh = useCallback(() => {
    if (!id || refreshing) return;
    setRefreshing(true);
    asked.current += 1;
    void refreshArtifact(botId, id).then(take).catch(() => { /* its state line says why on the next read */ }).finally(() => setRefreshing(false));
  }, [botId, id, refreshing, take]);
  if (!id || !summary) return null;
  return { summary, refreshing, refresh, dataChanged: read };
}

/** Refresh now, in the reader's bar: only when the page has a source. */
export function PageSourceRefresh({ source, className }: { source: PageSource | null; className: string }) {
  if (!source?.summary.source) return null;
  return (
    <button type="button" data-page-source-refresh="" disabled={source.refreshing} aria-label={t("artifacts.refreshNow")} title={t("artifacts.refreshNow")}
      className={className} onClick={source.refresh}>
      <RefreshCw size={17} aria-hidden="true" className={cn(source.refreshing && "animate-spin motion-reduce:animate-none")} />
    </button>
  );
}

/** When its data is from and how often it refreshes, or why it does not. */
export function PageSourceLine({ source }: { source: PageSource | null }) {
  if (!source) return null;
  return (
    <div data-page-source-state={source.summary.source ? source.summary.refresh.state : "static"} className="flex min-w-0 px-3 py-1">
      <ArtifactStatusLine artifact={source.summary} />
    </div>
  );
}
