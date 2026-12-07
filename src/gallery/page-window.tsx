/** Isolated gallery for headless screenshots of a page's own desktop window
 * (M-20261207-027): what the window draws around the page (PageWindowFrame:
 * its drag strip and, on Windows, its caption buttons), the page's header
 * keeping clear of the system's buttons, in each state of the window. Not
 * shipped in the app. The frame of the page is the gallery's synthetic page.
 * ?platform=darwin|win32|linux&lang=<code>&skin=<id>
 * &state=page|loading|gone|boot|error (the page; the app loading; the app
 * deleted; the very first frame, before the app draws; the error screen)
 * &appearance=own (an app drawn in its own style, not the app's) */
import "./page-window-bridge";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { PageWindowFrame } from "../components/artifacts/PageWindowChrome";
import { PageBoundary } from "../components/PageBoundary";
import { PageSurface } from "../components/PageViewer";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type useStore } from "../state/store";
import type { PublishedPageSummary } from "../../shared/published-pages";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const state = params.get("state") ?? "page";
const pageId = "galleryPage0001";
const now = Date.UTC(2026, 11, 7, 17, 0);
const page: PublishedPageSummary = {
  id: pageId, title: "Monthly report", status: "published", access: "link", expiresAt: null, currentVersion: 1,
  botId: "bot-gallery", threadId: "thread-gallery", createdAt: now - 86_400_000, updatedAt: now, expired: false, comments: 0,
  versions: [{ n: 1, kind: "html", title: "Monthly report", createdAt: now - 3_600_000, state: "published", bytes: 1400, botId: "bot-gallery" }],
  url: `https://sagax.example.com/pages/view/${"x".repeat(22)}.${"y".repeat(32)}`, path: "/pages/view/x", reachable: true,
  ...(params.get("appearance") === "own" ? { appearance: "own" as const } : {}),
};

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.pathname === "/api/auth/session") return reply({});
  if (url.pathname === "/api/pages/policy") return reply({ linkSharing: true });
  if (!url.pathname.startsWith(`/api/pages/${pageId}`)) return realFetch(input, init);
  if (state === "gone") return reply({ error: "This page does not exist.", code: "not_found" }, 404);
  const rest = url.pathname.slice(`/api/pages/${pageId}`.length);
  const version = /^\/versions\/(\d+)$/.exec(rest);
  if (version) return reply({ version: { n: Number(version[1]), kind: "html", title: page.title, state: "published", previewPath: `/pages/preview/${pageId}/${version[1]}` } });
  if (rest === "/capabilities") return reply({ capabilities: { data: [], viewer: false, open: false }, reads: [] });
  return reply({ page });
};

const store = { state: {}, dispatch: () => {}, flushBotPatches: async () => null } as unknown as ReturnType<typeof useStore>;

function Broken(): never {
  throw new Error("Synthetic error for the gallery");
}

function Body() {
  if (state === "boot") return null;
  // the window's error screen (main.tsx wraps the window in PageBoundary)
  if (state === "error") return <PageBoundary><Broken /></PageBoundary>;
  // the window's "loading" screen (ArtifactStandaloneWindow), as it draws it
  if (state === "loading") {
    return (
      <main className="flex h-dvh items-center justify-center bg-panel px-6 text-center text-[13px] text-ink-secondary" role="status">
        {t("artifacts.loading")}
      </main>
    );
  }
  // the page's own window (ArtifactStandaloneWindow's PageStandaloneFit)
  return (
    <main data-page-standalone={pageId} className="flex h-dvh min-h-0 flex-col bg-app text-ink">
      <PageSurface pageId={pageId} follow onClose={() => (window as unknown as { __closed?: boolean }).__closed = true} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BotEditorStore value={store}>
      <PageWindowFrame><Body /></PageWindowFrame>
    </BotEditorStore>
  </StrictMode>,
);
