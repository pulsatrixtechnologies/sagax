/** Isolated gallery for Playwright screenshots of the windows drawn like
 * Settings (2026-10-16, lot A): About, What's new, Update ready,
 * a confirmation, the keyboard shortcuts and Achievements. Not shipped.
 * ?skin=<id>&lang=<code>&view=about|notes|browse|highlights|update|confirm|shortcuts|achievements */
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AboutDialog } from "../components/AboutDialog";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { KeyboardShortcutsModal } from "../components/KeyboardShortcutsModal";
import { ReleaseNotesPrompt, WhatsNewPagesDialog } from "../components/ReleaseNotesPrompt";
import type { WhatsNewPage } from "../components/ReleaseNotesPages";
import { UpdateBanner } from "../components/UpdateBanner";
import { AchievementsScreen } from "../components/achievements/AchievementsScreen";
import { ACHIEVEMENTS } from "../../shared/achievements-catalog";
import { resetAchievementsForTests } from "../lib/achievements";
import { loadLocale } from "../lib/i18n";
import { requestReleaseNotes } from "../lib/release-notes-ui";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore } from "../state/store";
import "../styles.css";

// The build stamps these; the gallery names a real release.
Object.assign(globalThis, { __APP_VERSION__: "0.5.7", __BASE_VERSION__: "0.26.0", __BUILD_DATE__: "2026-11-12" });

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");
const view = params.get("view") ?? "about";

// No server here: loads never answer, so the fixtures stay.
window.fetch = () => new Promise<Response>(() => {});
const updaterState = {
  status: "downloaded" as const,
  version: "0.5.8",
  notes: "## Réglages\n\n* **Fenêtres façon Réglages** : À propos, notes de version et succès.\n\n## English\n\n## Settings\n\n* **Windows like Settings**.",
};
(window as unknown as { ogb: unknown }).ogb = {
  platform: "darwin",
  updater: { onState: (cb: (s: unknown) => void) => { cb(updaterState); return () => {}; }, install: () => {}, check: () => {} },
};

const unlocked = ACHIEVEMENTS.slice(0, 5).map((item) => item.id);
resetAchievementsForTests({
  status: "ready",
  snapshot: {
    points: 1240,
    maxPoints: 9000,
    level: { level: 7, from: 1050, to: 1400 },
    unlockedCount: unlocked.length,
    count: ACHIEVEMENTS.length,
    streak: 4,
    recent: unlocked.slice(0, 3),
    rewards: [],
    settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: false, title: null },
    items: ACHIEVEMENTS.map((item, index) => ({
      id: item.id,
      unlockedAt: unlocked.includes(item.id) ? "2026-10-15T12:00:00Z" : undefined,
      current: index % 3,
      target: 3,
    })),
  } as never,
});

const store = { state: { config: null, selectedId: null, achievementsFocus: { category: "all", nonce: 0 } }, dispatch: () => {} } as never;
let requested = false;

function highlightShot(dark: boolean, widths: number[]): string {
  const bg = dark ? "#161616" : "#f4f4f5";
  const ink = dark ? "#d4d4d8" : "#3f3f46";
  const accent = dark ? "#93c5fd" : "#1d4ed8";
  const bars = widths.map((width, index) => `<rect x="28" y="${40 + index * 28}" width="${width}" height="12" rx="6" fill="${index === 1 ? accent : ink}"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="${bg}"/><rect x="16" y="16" width="288" height="148" rx="12" fill="none" stroke="${ink}" stroke-opacity="0.35"/>${bars}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const HIGHLIGHT_COPY: Record<"en" | "fr", Array<Pick<WhatsNewPage, "title" | "lines">>> = {
  en: [
    { title: "Tools, in the reply", lines: ["Each tool call has its own row, its timer and its state.", "Open it to read the arguments and the result."] },
    { title: "Code blocks you can scan", lines: ["The file name and the line numbers stay with the code.", "The lines the bot talks about are marked."] },
    { title: "Reading follows the word", lines: ["The word being read lights up as the voice moves.", "Pause, change the speed, or jump to a word."] },
    { title: "Ideas for the next step", lines: ["Two or three suggestions sit under the last reply.", "A tap fills the message box. You send it when you want."] },
  ],
  fr: [
    { title: "Les outils, dans la réponse", lines: ["Chaque appel d'outil a sa ligne, son minuteur et son état.", "Ouvre-la pour lire les arguments et le résultat."] },
    { title: "Des blocs de code plus lisibles", lines: ["Le nom du fichier et les numéros de ligne restent avec le code.", "Les lignes dont le bot parle sont marquées."] },
    { title: "La lecture suit le mot", lines: ["Le mot lu s'allume pendant que la voix avance.", "Mets sur pause, change la vitesse, ou saute à un mot."] },
    { title: "Des idées pour la suite", lines: ["Deux ou trois suggestions sont sous la dernière réponse.", "Un toucher remplit la barre. Tu envoies quand tu veux."] },
  ],
};

function HighlightsGallery({ dark, lang }: { dark: boolean; lang: "en" | "fr" }) {
  const [detail, setDetail] = useState(false);
  useEffect(() => {
    if (detail) requestReleaseNotes("browse");
  }, [detail]);
  if (detail) return <ReleaseNotesPrompt />;
  const shots = [
    highlightShot(dark, [180, 120, 210]),
    highlightShot(dark, [90, 160, 70]),
    highlightShot(dark, [200, 140, 100]),
    highlightShot(dark, [150, 80, 190]),
  ];
  const pages: WhatsNewPage[] = HIGHLIGHT_COPY[lang].map((item, index) => ({ ...item, imageUrl: shots[index]! }));
  return (
    <WhatsNewPagesDialog
      pages={pages}
      version="0.9.0"
      date="2026-12-10"
      onClose={() => {}}
      onAllNotes={() => setDetail(true)}
    />
  );
}

function Gallery() {
  useEffect(() => {
    if (requested) return;
    requested = true;
    if (view === "notes") requestReleaseNotes("current");
    if (view === "browse") requestReleaseNotes("browse");
  }, []);
  return (
    <BotEditorStore value={store}>
      <div className="min-h-screen bg-app" data-gallery={view}>
        {view === "about" && <AboutDialog open onClose={() => {}} />}
        {(view === "notes" || view === "browse") && <ReleaseNotesPrompt />}
        {view === "highlights" && <HighlightsGallery dark={(skinParam ?? "pulsatrix") !== "pulsatrix-light"} lang={(params.get("lang") ?? "fr").toLowerCase().startsWith("fr") ? "fr" : "en"} />}
        {view === "update" && <UpdateBanner />}
        {view === "confirm" && (
          <ConfirmDialog
            open
            title="Supprimer Pepper?"
            body="Ses conversations et ses routines seront supprimées. Cette action est définitive."
            confirmLabel="Supprimer"
            onCancel={() => {}}
            onConfirm={() => {}}
          />
        )}
        {view === "shortcuts" && <KeyboardShortcutsModal open onClose={() => {}} />}
        {view === "achievements" && <div className="flex h-screen"><AchievementsScreen /></div>}
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
