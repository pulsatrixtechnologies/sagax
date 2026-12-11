// An open page shows its new version and its new data at once (M-20261210-015,
// D-20261210-026): the page.changed frames of the app's one live stream
// (/api/events, shared/page-changed.ts), never a timer of its own. The server
// sends a page's frames only to the people who may read it.
//   - a new version: the surface asks the page again with its own rights and
//     draws the newest one it is given, at the same place;
//   - new data: told to the page's frame through its bridge when the page
//     watches what changed (it reads it again in place, the frame stays);
//     otherwise the page is drawn again, at the same place;
//   - the stream lost frames it could not replay: the page is asked again.
// Nothing here reads more than the page already reads: no model call.
import { useEffect, useRef } from "react";

import { listenLiveFrames } from "@/lib/live-events";
import { parsePageChanged, parseTypingMessage, type PageChangedFrame } from "../../shared/page-changed";
import type { CapabilityBroker } from "../page-reader/capabilities";

/** Tell the page's frame what was read again. True when the page takes all
 * of it in place; false when only a new drawing shows it. Pure but for the
 * broker's own post. */
export function pushPageData(frame: PageChangedFrame, broker: Pick<CapabilityBroker, "dataChanged" | "connectorChanged" | "getState">): boolean {
  const sources = frame.sources ?? broker.getState().caps?.data ?? [];
  const connectors = frame.connectors ?? [];
  if (!sources.length && !connectors.length) return false;
  // every one is told (a watched one reads again); all must be watched to keep the frame
  const taken = [...sources.map((name) => broker.dataChanged(name)), ...connectors.map((name) => broker.connectorChanged(name))];
  return taken.every(Boolean);
}

/** A typing flag from the page's own frame, else null. Pure. */
export function acceptTyping(event: { source: unknown; data: unknown }, frame: Window | null): boolean | null {
  if (!frame || event.source !== frame) return null;
  return parseTypingMessage(event.data);
}

export interface PageLiveHandlers {
  /** The page has a newer version, or the stream lost frames: ask it again. */
  onVersion(): void;
  /** What the page reads was read again on the server. */
  onData(frame: PageChangedFrame): void;
}

/** The open page's own page.changed frames, from the app's live stream. */
export function usePageLiveUpdates(pageId: string, handlers: PageLiveHandlers): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => listenLiveFrames({
    onFrame: (raw) => {
      const frame = parsePageChanged(raw);
      if (!frame || frame.pageId !== pageId) return;
      if (frame.change === "version") ref.current.onVersion();
      else ref.current.onData(frame);
    },
    onMissedFrames: () => ref.current.onVersion(),
  }), [pageId]);
}
