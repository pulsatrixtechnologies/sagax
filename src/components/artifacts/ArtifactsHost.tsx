// App-wide pages that refresh themselves (M-20261210-003): the system
// windows of the ones a bot or an older Sagax popped out, kept matching the
// server (artifact-windows.ts), and the open requests of the palette, the
// Library, the chat card and the Outputs. Since D-20261211-001 every one of
// them opens in the page reader like any page (openPage, src/lib/open-page.ts):
// over its conversation when it is on screen, else in a window of its own.
// There is no second viewer and no side panel of its own any more.
import { useCallback, useEffect } from "react";

import {
  listenArtifactReattach,
  OPEN_ARTIFACT_EVENT,
  OPEN_ARTIFACT_WINDOW_EVENT,
  type OpenArtifactDetail,
} from "@/lib/artifact-events";
import { useAllArtifacts } from "@/lib/artifacts";
import { setLibraryPage } from "@/lib/library-page";
import { hasPagePanelHost, openPage, type PageOpenWhere } from "@/lib/open-page";
import { RecordOwnWindowsHost } from "../record-window/RecordOwnWindow";
import {
  dockArtifactWindow,
  migrateLegacyArtifactPanels,
  ownArtifactWindowClosed,
  reconcileArtifactWindows,
} from "./artifact-windows";

export function ArtifactsHost() {
  // Every self-refreshing page this viewer sees, kept current by the
  // server's frames: the popped ones are the windows that should be open.
  const { artifacts } = useAllArtifacts(true);
  // Floating panels an older Sagax restored for artifacts: dropped.
  useEffect(() => migrateLegacyArtifactPanels(), []);
  // Only a list the server answered decides: offline, open windows stay.
  useEffect(() => {
    if (artifacts) reconcileArtifactWindows(artifacts);
  }, [artifacts]);
  // The person closed a system window: an artifact's is docked, a page's
  // (`page:…`) is ignored (ownArtifactWindowClosed).
  useEffect(() => window.ogb?.artifactWindow?.onClosed(ownArtifactWindowClosed), []);

  /** The page reader, like any page: its conversation names where it opens. */
  const open = useCallback((detail: OpenArtifactDetail, where: PageOpenWhere) => {
    if (!detail?.botId || !detail.artifactId) return;
    const known = artifacts?.find((artifact) => artifact.id === detail.artifactId);
    // one place for every page: a window an older Sagax popped closes as it opens here
    if (known?.popped) void dockArtifactWindow({ id: detail.artifactId, botId: detail.botId }).catch(() => {});
    void openPage({ pageId: detail.artifactId, botId: detail.botId, threadId: known?.threadId ?? "", title: detail.title }, where);
  }, [artifacts]);

  useEffect(() => {
    const beside = (event: Event) => open((event as CustomEvent<OpenArtifactDetail>).detail, "panel");
    const ownWindow = (event: Event) => open((event as CustomEvent<OpenArtifactDetail>).detail, "window");
    window.addEventListener(OPEN_ARTIFACT_EVENT, beside);
    window.addEventListener(OPEN_ARTIFACT_WINDOW_EVENT, ownWindow);
    return () => {
      window.removeEventListener(OPEN_ARTIFACT_EVENT, beside);
      window.removeEventListener(OPEN_ARTIFACT_WINDOW_EVENT, ownWindow);
    };
  }, [open]);

  // Docking returns the page to the main window even if its chat is elsewhere.
  useEffect(() => listenArtifactReattach((detail) => {
    if (hasPagePanelHost(detail.botId)) {
      open(detail, "panel");
      return;
    }
    const known = artifacts?.find((artifact) => artifact.id === detail.artifactId);
    setLibraryPage({ ...detail, kind: "artifact", threadId: known?.threadId });
  }), [artifacts, open]);

  // a record's own desktop window speaks to this window (M-20261210-006)
  return <RecordOwnWindowsHost />;
}
