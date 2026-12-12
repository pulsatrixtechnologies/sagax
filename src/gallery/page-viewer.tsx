/** Isolated gallery for headless screenshots of a published page's full-page
 * surface (src/components/PageViewer.tsx PageSurface) and its card. Not shipped in the app.
 * ?lang=<code>&skin=<id>&page=<pageId>&kind=html|markdown|presentation
 * &status=published|draft&policy=off&view=dialog|card&deleted=1 (the page was
 * deleted: every /api/pages/<id> call answers the server's 404)
 * &window=1 draws the page as an own desktop window (follow + mock
 * artifactWindowSelf) so Always on top (#2046) shows in « ⋯ »
 * &caps=1 the page declares what it reads (#3413: the card's line, the strip)
 * &menu=1 opens the more menu; &ontop=1 starts Always on top checked
 * The page id must be one a pages server behind /pages/ knows (the capture
 * script runs one); without it the frame shows that server's 404. Every
 * message the viewer sends to a bot lands in window.__sent and every write in
 * window.__writes, so a headless run can check what one click did.
 * &live=1 (D-20261210-026): window.__pageChanged(n) adds version n and sends
 * the page.changed frame the app's live stream would carry; &updated=1 draws
 * the quiet line a person typing in the page sees instead.
 * &rich=1 four versions (one declined, one the person's own); &empty=1 no
 * comment yet and readers' comments off; &load=slow|fail the side panel's
 * own reads (comments, source, design systems) never answer, or fail. In
 * annotation mode a click on a line of the page adds a numbered note. */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";

import { PageSurface } from "../components/PageViewer";
import { PagePublishCard } from "../components/PublishedPages";
import { PageUpdatedLine } from "../components/PageEditUndo";
import { publishLiveFrame } from "../lib/live-events";
import { pageVersionChanged } from "../../shared/page-changed";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type Message, type useStore } from "../state/store";
import type { PageComment, PageKind, PublishedPageSummary } from "../../shared/published-pages";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");
const pageId = params.get("page") ?? "galleryPage0001";
const kind = (params.get("kind") ?? "html") as PageKind;
const published = params.get("status") !== "draft";
const linkSharing = params.get("policy") !== "off";
const deleted = params.get("deleted") === "1";
const declares = params.get("caps") === "1";
const ownWindow = params.get("window") === "1";
const openMenu = params.get("menu") === "1";
let onTop = params.get("ontop") === "1";
const rich = params.get("rich") === "1";
const empty = params.get("empty") === "1";
const load = params.get("load");
/** A side panel's own read, as &load asks: never answered, or refused. */
const panelRead = (): Promise<Response> | null => load === "slow" ? new Promise(() => {}) : load === "fail" ? Promise.resolve(new Response("{}", { status: 500 })) : null;
const designSystems = [
  { id: "sagax", name: "Sagax", summary: "The app's own look", tokens: { "--bg": "#f7f6f3", "--surface": "#ffffff", "--fg": "#1c1c1c", "--accent": "#3b6cf6" }, own: false },
  { id: "ledger", name: "Ledger", summary: "Dense tables and figures", tokens: { "--bg": "#0f1115", "--surface": "#191c22", "--fg": "#eef0f4", "--accent": "#35c28b" }, own: false },
  { id: "almanac", name: "Almanac", summary: "Warm paper and serif titles", tokens: { "--bg": "#fbf5ea", "--surface": "#fffaf0", "--fg": "#2b2118", "--accent": "#c2552d" }, own: false },
  { id: "nimbus-kit", name: "Nimbus kit", summary: "Taken from your code", tokens: { "--bg": "#f2f6fb", "--surface": "#ffffff", "--fg": "#14213d", "--accent": "#7a5af8" }, own: true },
];

declare global {
  interface Window { __sent: unknown[]; __writes: unknown[]; __alwaysOnTop?: boolean }
}
window.__sent = [];
window.__writes = [];
window.__alwaysOnTop = onTop;
if (ownWindow) {
  window.artifactWindowSelf = {
    fitContent: async () => null,
    // the desktop app tells when the cursor is over the window (#2336); here
    // the document's own mouse events stand in for it
    onPointer: (cb) => {
      const enter = () => cb(true);
      const leave = () => cb(false);
      document.addEventListener("mousemove", enter);
      document.documentElement.addEventListener("mouseleave", leave);
      return () => { document.removeEventListener("mousemove", enter); document.documentElement.removeEventListener("mouseleave", leave); };
    },
    isAlwaysOnTop: async () => onTop,
    setAlwaysOnTop: async (on) => {
      onTop = on === true;
      window.__alwaysOnTop = onTop;
      window.__writes.push({ method: "ALWAYS_ON_TOP", on: onTop });
      return true;
    },
  };
}

const now = Date.UTC(2026, 9, 21, 15, 0);
let page: PublishedPageSummary = {
  id: pageId,
  title: kind === "presentation" ? "Bilan du trimestre" : "Rapport mensuel",
  status: published ? "published" : "draft",
  access: published ? "link" : "private",
  expiresAt: null,
  currentVersion: published ? 2 : null,
  botId: "bot-gallery",
  threadId: "thread-gallery",
  createdAt: now - 86_400_000,
  updatedAt: now,
  expired: false,
  versions: [
    { n: 1, kind, title: "Rapport mensuel", createdAt: now - 86_400_000, state: "proposed", bytes: 1200, botId: "bot-gallery" },
    { n: 2, kind, title: "Rapport mensuel", createdAt: now - 3_600_000, state: published ? "published" : "proposed", bytes: 1400, botId: "bot-gallery" },
    ...(rich ? [
      { n: 3, kind, title: "Rapport mensuel", createdAt: now - 1_800_000, state: "declined" as const, bytes: 1500, botId: "bot-gallery" },
      { n: 4, kind, title: "Rapport mensuel", createdAt: now - 600_000, state: "proposed" as const, bytes: 1600, botId: "bot-gallery", author: "person" as const },
    ] : []),
  ],
  comments: empty ? 0 : 1,
  ...(published ? { url: `https://sagax.example.com/pages/view/${"x".repeat(22)}.${"y".repeat(32)}`, path: "/pages/view/x", reachable: true } : {}),
};
let comments: PageComment[] = empty ? [] : [
  { id: "c1", at: now - 1_800_000, text: "Ajouter les chiffres de septembre.", version: 2, anchor: { tag: "h2", text: "Ventes", path: "body > h2" } },
];

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
  const base = `/api/pages/${pageId}`;
  if (url.pathname === "/api/auth/session") return reply({});
  if (url.pathname === "/api/pages/policy") return reply({ linkSharing });
  if (url.pathname === "/api/pages/design-systems") return panelRead() ?? reply({ systems: designSystems });
  if (!url.pathname.startsWith(base)) return realFetch(input, init);
  if (deleted) return reply({ error: "This page does not exist.", code: "not_found" }, 404);
  if (method !== "GET") window.__writes.push({ method, path: url.pathname, body });
  const rest = url.pathname.slice(base.length);
  const source = /^\/versions\/(\d+)\/source$/.exec(rest);
  if (source) {
    const held = panelRead();
    if (held) return held;
    const content = kind === "presentation"
      ? "# Bilan du trimestre\n\nOctobre 2026\n\n---\n\n## Ventes\n\n- Septembre : en hausse\n- Octobre : stable\n\n---\n\n## Prochaines étapes\n\n1. Relancer les clients\n2. Préparer le budget"
      : `<!doctype html><html><body${kind === "design" ? ' data-sagax-design-system="ledger"' : ""}>${declares ? '<script type="application/sagax-capabilities+json">{"data":["team-board"],"viewer":true,"open":true,"files":["download"]}</script>' : ""}<h1>Rapport mensuel</h1><h2>Ventes</h2><p>Les ventes de septembre sont en hausse.</p></body></html>`;
    return reply({ version: { n: Number(source[1]), kind, title: page.title }, content });
  }
  const version = /^\/versions\/(\d+)$/.exec(rest);
  if (version) return reply({ version: { n: Number(version[1]), kind, title: page.title, state: "published", previewPath: `/pages/preview/${pageId}/${version[1]}` } });
  if (rest === "/versions" && method === "POST") {
    const n = page.versions.length + 1;
    page = { ...page, versions: [...page.versions, { n, kind, title: page.title, createdAt: Date.now(), state: "proposed", bytes: 10, botId: page.botId, author: "person" }] };
    return reply({ page, version: n }, 201);
  }
  if (rest === "/capabilities") return reply(declares
    ? { capabilities: { data: ["team-board"], viewer: true, open: true, files: ["download"] }, reads: [{ name: "team-board", label: "The work of your coding teams" }] }
    : { capabilities: { data: [], viewer: false, open: false }, reads: [] });
  if (rest === "/reader-comments" && empty) return reply({ enabled: false, allowed: true, comments: [] });
  if ((rest === "/reader-comments" || rest === "/comments") && method === "GET" && load) return panelRead()!;
  if (rest === "/reader-comments") return reply({ enabled: true, allowed: true, comments: [
    { id: "r1", at: now - 600_000, name: "Marie", text: "Très clair, merci!", status: "pending" },
    { id: "r2", at: now - 7_200_000, name: "Luc", text: "Les chiffres d'août manquent.", status: "approved" },
  ] });
  if (rest === "/comments" && method === "GET") return reply({ comments });
  if (rest === "/comments" && method === "POST") {
    const comment = { id: `c${comments.length + 1}`, at: Date.now(), text: String(body?.text ?? "") } as PageComment;
    comments = [...comments, comment];
    return reply({ comment }, 201);
  }
  if (rest === "" && method === "PATCH" && typeof body?.title === "string") {
    page = { ...page, title: body.title };
    return reply({ page });
  }
  if (rest === "" || rest === "/publish" || rest === "/revoke") return reply({ page });
  return reply({ ok: true });
};

(window as unknown as { __pageChanged(n: number): void }).__pageChanged = (n: number) => {
  page = { ...page, title: "Rapport mensuel (octobre)", versions: [...page.versions, { n, kind, title: "Rapport mensuel", createdAt: now, state: "proposed", bytes: 1500, botId: page.botId }] };
  publishLiveFrame(pageVersionChanged(pageId, n, false));
};

const store = {
  state: { bots: [] },
  dispatch: (action: unknown) => { window.__sent.push(action); },
  flushBotPatches: async () => null,
} as unknown as ReturnType<typeof useStore>;

const message = {
  id: "m1", role: "bot", kind: "text", at: now, text: "Page proposée",
  pagePublish: { pageId, version: published ? 2 : 1, title: page.title },
} as unknown as Message;

function Gallery() {
  const [open, setOpen] = useState(params.get("view") !== "card");
  return (
    <div className="min-h-screen bg-canvas p-6 text-ink" data-gallery-page-viewer="">
      <div className="mx-auto max-w-[760px]">
        <div className="mb-3 rounded-2xl bg-card px-4 py-3 text-[14px]">Voici la page demandée.</div>
        <PagePublishCard message={message} />
        <button type="button" data-gallery-open className="text-[12px] text-accent" onClick={() => setOpen(true)}>open</button>
      </div>
      {/* the open page: conversation panel, or own-window mode (?window=1) */}
      {open && (
        <div className="fixed inset-0 z-50 flex" data-gallery-page-surface="">
          <PageSurface pageId={pageId} follow={ownWindow} onClose={() => setOpen(false)} />
          {params.get("updated") === "1" && <PageUpdatedLine onReload={() => {}} onClose={() => {}} />}
        </div>
      )}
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

if (openMenu) {
  void (async () => {
    for (let i = 0; i < 60; i += 1) {
      await new Promise((done) => setTimeout(done, 50));
      const button = document.querySelector<HTMLButtonElement>("[data-page-more]");
      if (button) {
        button.click();
        return;
      }
    }
  })();
}
