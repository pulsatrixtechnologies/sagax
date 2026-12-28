// A window of its own (#1140): the page behind
// `/artifact-window#bot=<id>&artifact=<id>`, drawn by the desktop app in a
// separate BrowserWindow (electron/artifact-window.mjs) that can sit outside
// the app's frame, beside the work or on another monitor, or opened in a
// browser tab where there is no desktop app. A page's window (`page:<id>`),
// a bot's own chat (`chat:<botId>`), or a page that refreshes itself that a
// bot or an older Sagax popped out under its own id: since D-20261211-001
// that one too is the page reader (PageSurface), with Share, Refresh and its
// versions, like any page; there is no second viewer. Its own store, like
// any other tab of the app. Closing the window docks it (artifact-windows.ts).
import { Columns2, MonitorDown } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { StoreProvider } from "@/state/store";
import { useStoreFields } from "@/state/store-selector";
import { installApp, linkAppManifest, useBrowserInstall, useInstallState } from "@/lib/browser-app-install";
import { cn } from "@/lib/cn";
import { effectiveLanguage, useLanguageChoice } from "@/lib/language-preference";
import { setLocale, t } from "@/lib/i18n";
import { usePageLookSync } from "@/lib/page-look-sync";
import { readPageWindowFitBridge, startPageWindowFit } from "@/lib/page-window-fit";
import { PageSurface, type PageSurfaceProps } from "../PageViewer";
import { pageIdOfWindow, pageWindowId } from "@/lib/page-windows";
import { botIdOfChatWindow } from "@/lib/chat-windows";
import { BotChatWindow } from "../BotChatWindow";
import { isRecordWindowId } from "@/lib/record-own-windows";
import { RecordOwnWindowView } from "../record-window/RecordOwnWindow";
import { signalArtifactReattach, type OpenArtifactDetail } from "@/lib/artifact-events";
import { isArtifactId } from "../../../shared/artifacts";
import { dockArtifactWindow } from "./artifact-windows";

const ID = /^[a-zA-Z0-9:_-]{1,128}$/;

function subscribeHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}
const currentHash = () => location.hash;

/** The bot and artifact an own-window address names, or null. */
export function readArtifactWindowTarget(hash: string): { botId: string; artifactId: string } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const botId = params.get("bot") ?? "";
  const artifactId = params.get("artifact") ?? "";
  return ID.test(botId) && ID.test(artifactId) ? { botId, artifactId } : null;
}

/** The page a window draws: a page's window (`page:<id>`), or a page that
 * refreshes itself popped out under its own id (D-20261211-001): a page like
 * any other. Null for anything else. Pure. */
export function windowPageId(windowId: string): string | null {
  return pageIdOfWindow(windowId) ?? (windowId.includes(":") ? null : pageIdOfWindow(pageWindowId(windowId)));
}

function ArtifactStandaloneBody() {
  const state = useStoreFields("hydrated", "config");
  const hash = useSyncExternalStore(subscribeHash, currentHash);
  const target = readArtifactWindowTarget(hash);
  const ready = state.hydrated === true && state.config != null;

  // A detached page has its own module state and no main-window PageLookSync.
  usePageLookSync(ready && !!target && !!windowPageId(target.artifactId));

  // This device's language, else the server's, as the main window does.
  const language = effectiveLanguage(useLanguageChoice(), state.config?.language);
  const [, setLocaleEpoch] = useState(0);
  useEffect(() => {
    setLocale(language || globalThis.navigator?.language);
    setLocaleEpoch((epoch) => epoch + 1);
  }, [language]);

  if (!target || !ready) {
    return (
      <main className="flex h-dvh items-center justify-center bg-panel px-6 text-center text-[13px] text-ink-secondary" role="status">
        {target ? t("artifacts.loading") : t("artifacts.error")}
      </main>
    );
  }
  // a page's window (src/lib/page-windows.ts): the same surface as the page
  // open over its conversation; × closes the window
  // a bot's own chat (src/lib/chat-windows.ts): the chat view, no sidebar
  const chatBotId = botIdOfChatWindow(target.artifactId);
  if (chatBotId) return <BotChatWindow botId={chatBotId} />;
  // a record of a connected product (src/lib/record-own-windows.ts): its record window, filling the window
  if (isRecordWindowId(target.artifactId)) return <RecordOwnWindowView windowId={target.artifactId} />;
  const pageId = windowPageId(target.artifactId);
  if (pageId) {
    // on the web, the app's own manifest (#6606): the browser's install of
    // this window names the app and its window opens on the app
    return <AppWindow pageId={pageId} legacyWindow={pageId === target.artifactId} />;
  }
  return (
    <main className="flex h-dvh items-center justify-center bg-panel px-6 text-center text-[13px] text-ink-secondary" role="status">
      {t("artifacts.error")}
    </main>
  );
}

/** An app in its own window: its own manifest for the browser's install
 * (#6606), and "Install on this computer" where it can work (the desktop app,
 * #6601; the browser, which must have offered an install or have the app). */
function AppWindow({ pageId, legacyWindow }: { pageId: string; legacyWindow: boolean }) {
  const browser = useBrowserInstall();
  const { where, installed } = useInstallState(pageId);
  const install = where === null ? null : {
    id: "install",
    Icon: MonitorDown,
    checked: installed,
    label: t(installed ? "pages.uninstall" : "pages.install"),
    run: () => { void installApp(pageId, document.title, !installed, browser.install); },
  };
  return <PageStandaloneFit pageId={pageId} legacyWindow={legacyWindow} install={install} />;
}

/** A page in its own desktop window: measure the content and ask Electron to
 * size the BrowserWindow to it (#2051), its bar (a row above the app,
 * M-20261207-027) included. In a browser tab the bridge is absent and the
 * page fills the viewport as before. */
function PageStandaloneFit({ pageId, legacyWindow, install }: { pageId: string; legacyWindow: boolean; install?: PageSurfaceProps["install"] }) {
  const rootRef = useRef<HTMLElement>(null);
  const dockTarget = useRef<OpenArtifactDetail | null>(null);
  const [fitHeight, setFitHeight] = useState<number | null>(null);

  // the app's own manifest for the browser's install (#6606); the product's
  // manifest stays linked by the page
  useEffect(() => linkAppManifest(pageId), [pageId]);

  useEffect(() => {
    const root = rootRef.current;
    const bridge = readPageWindowFitBridge();
    if (!root || !bridge) return;
    const bar = () => root.querySelector<HTMLElement>("[data-page-header]")?.offsetHeight ?? 0;
    return startPageWindowFit({
      root,
      getFrame: () => root.querySelector<HTMLIFrameElement>("[data-page-viewer-frame]"),
      bridge,
      chromeHeight: bar,
      onContentHeight: (height) => setFitHeight(height + bar()),
    });
  }, [pageId]);

  const dock = () => {
    const target = dockTarget.current;
    if (!target) return;
    signalArtifactReattach(target);
    if (legacyWindow) {
      void dockArtifactWindow({ id: target.artifactId, botId: target.botId }).catch(() => {}).finally(() => window.close());
    } else {
      window.close();
    }
  };

  return (
    <main
      ref={rootRef}
      data-page-standalone={pageId}
      className={cn("flex min-h-0 flex-col bg-app text-ink", fitHeight == null && "h-dvh")}
      style={fitHeight != null ? { height: fitHeight } : undefined}
    >
      <PageSurface
        pageId={pageId}
        follow
        onClose={() => window.close()}
        onChange={(page) => {
          dockTarget.current = { botId: page.botId, artifactId: page.id, title: page.title };
          if (page.title) document.title = page.title;
        }}
        extraAction={isArtifactId(pageId) ? {
          id: "dock-side", Icon: Columns2, label: t("artifacts.dockSide"), run: dock,
        } : null}
        install={install}
      />
    </main>
  );
}

export function ArtifactStandaloneWindow() {
  return (
    <StoreProvider>
      <ArtifactStandaloneBody />
    </StoreProvider>
  );
}
