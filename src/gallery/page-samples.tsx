/** Isolated gallery for headless screenshots of the published pages page
 * (src/components/PublishedPagesPage.tsx) with its samples (#6419). Not
 * shipped in the app. ?lang=<code>&skin=<id>&open=<sample id> (the sample
 * opened full size)&published=0 (nothing online: the empty state)
 * &manage=<page id> (that page's Manage window; &ask=delete opens it on the
 * delete question); &app=<page id> (that app opened in place of the list,
 * M-20261207-004). window.__botWrites(<page id>) adds a version to that app,
 * as its bot would (the open app follows it). &former=0 leaves out the
 * former artifact the catalogue lists among the person's apps
 * (D-20261209-036); its still is answered by the capture script.
 * The samples are the real ones; the gallery's dev server answers each
 * sample's preview address with its own document (vite.gallery.config.ts).
 * Every write lands in window.__writes. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { PublishedPagesPage } from "../components/PublishedPagesPage";
import { loadLocale } from "../lib/i18n";
import { pageAppSampleFacts, PAGE_APP_SAMPLES, sampleCopyTitle } from "../lib/page-app-samples";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type useStore } from "../state/store";
import { summarizeArtifact } from "../../shared/artifacts";
import { formerArtifactPage, formerArtifactVersion } from "../../shared/page-catalog";
import type { PublishedPageSummary } from "../../shared/published-pages";
import { formerArtifactSample } from "./former-artifact-sample";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");

declare global {
  interface Window { __writes: unknown[]; __botWrites(id: string): void }
}
window.__writes = [];

const now = Date.UTC(2026, 11, 6, 15, 0);
const french = (params.get("lang") ?? "fr") === "fr";
const own = (id: string, title: string, published: boolean, age: number): PublishedPageSummary => ({
  id, title, status: published ? "published" : "draft", access: "private", expiresAt: null, currentVersion: published ? 1 : null,
  botId: "bot-gallery", threadId: "thread-gallery", createdAt: now - age, updatedAt: now - age, expired: false,
  versions: [{ n: 1, kind: "html", title, createdAt: now - age, state: published ? "published" : "proposed", bytes: 1200, botId: "bot-gallery" }],
});
const former = formerArtifactSample(french, now);
const formerVersions = [1, 2].map((rev) => ({ rev, at: former.createdAt + rev * 86_400_000, title: former.title, html: former.html }));
const mine: PublishedPageSummary[] = [
  ...(params.get("former") === "0" ? [] : [formerArtifactPage(summarizeArtifact(former), formerVersions.map((version) => formerArtifactVersion(former, { ...version, bytes: version.html.length })), former.html.length)]),
  own("galleryDraft001", french ? "Suivi des projets" : "Project tracker", false, 2 * 86_400_000),
  ...(params.get("published") === "0" ? [] : [
    own("galleryPage0001", french ? "Rapport mensuel" : "Monthly report", true, 86_400_000),
    own("galleryPage0002", french ? "Accueil des nouveaux" : "Onboarding guide", true, 9 * 86_400_000),
  ]),
];

window.__botWrites = (id) => {
  const target = mine.find((page) => page.id === id);
  const last = target?.versions.at(-1);
  if (!target || !last) return;
  target.versions = [...target.versions, { ...last, n: last.n + 1, createdAt: Date.now() }];
  if (target.status === "published") target.currentVersion = last.n + 1;
};

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  const method = init?.method ?? "GET";
  if (url.pathname === "/api/auth/session") return reply({});
  if (url.pathname === "/api/pages/policy") return reply({ linkSharing: true });
  if (url.pathname === "/api/pages" && method === "GET") return reply({ catalog: true, pages: mine });
  if (url.pathname === `/api/bots/${former.botId}/artifacts/${former.id}`) {
    if (method === "GET") return reply({ artifact: former, versions: formerVersions });
    window.__writes.push({ method, path: url.pathname, body: init?.body });
    if (method === "PATCH") Object.assign(former, JSON.parse(String(init?.body ?? "{}")));
    return reply({ artifact: summarizeArtifact(former) });
  }
  const version = /^\/api\/pages\/(gallery[A-Za-z0-9]+)\/versions\/(\d+)$/.exec(url.pathname);
  if (version) return reply({ version: { previewPath: `/pages/preview/${version[1]}/${version[2]}` } });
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
  const one = /^\/api\/pages\/(gallery[A-Za-z0-9]+)$/.exec(url.pathname);
  const target = one ? mine.find((page) => page.id === one[1]) : undefined;
  if (target && method === "GET") return reply({ page: { ...target } });
  if (target && method === "PATCH") {
    window.__writes.push({ method, path: url.pathname, body: init?.body });
    Object.assign(target, JSON.parse(String(init?.body ?? "{}")));
    return reply({ page: { ...target } });
  }
  if (url.pathname.startsWith("/api/")) return reply({ ok: true });
  return realFetch(input, init);
};

const store = {
  state: { groups: [], config: null, bots: [{ id: "bot-gallery", name: "Atlas" }] },
  dispatch: () => undefined,
  flushBotPatches: async () => null,
} as unknown as ReturnType<typeof useStore>;

function Gallery() {
  return (
    <div className="flex h-screen bg-canvas text-ink" data-gallery-page-samples="">
      <PublishedPagesPage />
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

const managed = params.get("manage");
if (managed) {
  const action = params.get("ask") === "delete" ? "delete" : "manage";
  const timer = window.setInterval(() => {
    const card = document.querySelector(`[data-page-app="${CSS.escape(managed)}"]`);
    const item = card?.querySelector<HTMLButtonElement>(`[data-page-tile-action="${action}"]`);
    if (item) { window.clearInterval(timer); item.click(); return; }
    if (!card?.querySelector("[role=menu]")) card?.querySelector<HTMLButtonElement>("[data-page-tile-more]")?.click();
  }, 100);
}

if (params.get("appearance") === "own") {
  const wearOwn = () => {
    for (const frame of document.querySelectorAll("iframe")) {
      if (!frame.src.includes("/pages/preview/sample-")) continue;
      const url = new URL(frame.src, location.href);
      if (url.searchParams.get("appearance") === "own") continue;
      url.searchParams.set("appearance", "own");
      frame.src = `${url.pathname}${url.search}`;
    }
  };
  wearOwn();
  new MutationObserver(wearOwn).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
}

const app = params.get("app");
if (app) {
  const timer = window.setInterval(() => {
    const button = document.querySelector<HTMLButtonElement>(`[data-page-app="${CSS.escape(app)}"] [data-page-tile-open]`);
    if (!button) return;
    window.clearInterval(timer);
    button.click();
  }, 100);
}

const wanted = params.get("open");
if (wanted) {
  const timer = window.setInterval(() => {
    const button = document.querySelector<HTMLButtonElement>(`[data-page-sample="${CSS.escape(wanted)}"] [data-page-tile-open]`);
    if (!button || button.disabled) return;
    window.clearInterval(timer);
    button.click();
  }, 100);
}
