/** Isolated gallery for headless screenshots of the pages screen with its
 * samples (#6419: src/components/PageSamplesGallery.tsx). Not shipped in the
 * app. ?lang=<code>&skin=<id>&open=<sample id> (the sample opened full size).
 * The samples are the real ones; the gallery's dev server answers each
 * sample's preview address with its own document (vite.gallery.config.ts).
 * Every write lands in window.__writes. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { PublishedPagesSettings } from "../components/PublishedPages";
import { loadLocale } from "../lib/i18n";
import { pageAppSampleFacts, PAGE_APP_SAMPLES, sampleCopyTitle } from "../lib/page-app-samples";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type useStore } from "../state/store";
import type { PublishedPageSummary } from "../../shared/published-pages";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");

declare global {
  interface Window { __writes: unknown[] }
}
window.__writes = [];

const now = Date.UTC(2026, 11, 6, 15, 0);
const mine: PublishedPageSummary[] = [{
  id: "galleryPage0001", title: "Rapport mensuel", status: "published", access: "private", expiresAt: null, currentVersion: 1,
  botId: "bot-gallery", threadId: "thread-gallery", createdAt: now - 86_400_000, updatedAt: now, expired: false,
  versions: [{ n: 1, kind: "html", title: "Rapport mensuel", createdAt: now - 86_400_000, state: "published", bytes: 1200, botId: "bot-gallery" }],
}];

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  const method = init?.method ?? "GET";
  if (url.pathname === "/api/auth/session") return reply({});
  if (url.pathname === "/api/pages/policy") return reply({ linkSharing: true });
  if (url.pathname === "/api/pages" && method === "GET") return reply({ pages: mine });
  if (url.pathname === "/api/pages/samples") {
    return reply({ samples: PAGE_APP_SAMPLES.map((sample) => {
      const { content, ...facts } = pageAppSampleFacts(sample);
      return { ...facts, bytes: content.length, previewPath: `/pages/preview/${sample.id}/1` };
    }) });
  }
  const copy = /^\/api\/pages\/samples\/([a-z0-9-]+)\/copy$/.exec(url.pathname);
  if (copy && method === "POST") {
    const sample = PAGE_APP_SAMPLES.find((entry) => entry.id === copy[1]);
    if (!sample) return reply({ error: "No sample has that id.", code: "not_found" }, 404);
    window.__writes.push({ method, path: url.pathname });
    const title = sampleCopyTitle(sample.title, mine.map((page) => page.title));
    const page: PublishedPageSummary = {
      id: `galleryCopy${String(mine.length).padStart(4, "0")}`, title, status: "draft", access: "private", expiresAt: null, currentVersion: null,
      botId: sample.id, threadId: `sample:${sample.id}`, createdAt: now, updatedAt: now, expired: false,
      versions: [{ n: 1, kind: "html", title, createdAt: now, state: "proposed", bytes: sample.content.length, botId: sample.id, author: "person" }],
    };
    mine.push(page);
    return reply({ page });
  }
  if (url.pathname.startsWith("/api/")) return reply({ ok: true });
  return realFetch(input, init);
};

const store = {
  state: { groups: [], config: null },
  dispatch: () => undefined,
  flushBotPatches: async () => null,
} as unknown as ReturnType<typeof useStore>;

function Gallery() {
  return (
    <div className="min-h-screen bg-canvas p-3 text-ink sm:p-6" data-gallery-page-samples="">
      <div className="mx-auto max-w-[760px]">
        <PublishedPagesSettings personal />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BotEditorStore value={store}>
      <Gallery />
    </BotEditorStore>
  </StrictMode>,
);

const wanted = params.get("open");
if (wanted) {
  const timer = window.setInterval(() => {
    const button = document.querySelector<HTMLButtonElement>(`[data-page-sample="${CSS.escape(wanted)}"] [data-page-sample-open]`);
    if (!button || button.disabled) return;
    window.clearInterval(timer);
    button.click();
  }, 100);
}
