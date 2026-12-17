/** Isolated gallery for headless screenshots of the remote screen card's
 * refused states (mockup B, D-20261216-019): the denied Mac screen and the
 * Wayland read-only screen, drawn by the real RemoteScreenCard. The screen
 * poll never answers, like a denied capture or a Wayland-only session. Not
 * shipped. ?skin=<id>&lang=<code> */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { RemoteSessionView } from "../../shared/remote-session";
import { RemoteScreenCard } from "../components/remote-session/RemoteScreenCard";
import { CHAT_COLUMN_CLASS } from "../lib/chat-bubble-width";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/screen")) return new Response(JSON.stringify({ error: "The screen is not available." }), { status: 404 });
  return realFetch(input, init);
};

const NOW = Date.now();
const view: RemoteSessionView = {
  id: "0123456789ab",
  code: "BQDHS7",
  state: "connected",
  os: "windows",
  elevated: false,
  endAt: new Date(NOW + 2 * 3_600_000).toISOString(),
  hostname: "POSTE-02",
  osName: "Windows 11 Professionnel",
  user: "exemple\\usager",
  inventory: "ready",
  suggestions: [],
};
const deniedView: RemoteSessionView = { ...view, id: "aaaaaaaaaaaa", code: "AAAAAA", os: "macos", hostname: "MAC-EXEMPLE", osName: "macOS 15.2", screenDenied: true };
const readOnlyView: RemoteSessionView = { ...view, id: "bbbbbbbbbbbb", code: "BBBBBB", os: "linux", hostname: "PC-EXEMPLE", osName: "Ubuntu 24.04 LTS", screenReadOnly: true };

function Gallery() {
  return (
    <div className="min-h-screen bg-app px-5 py-6 text-ink">
      <div className={`${CHAT_COLUMN_CLASS} flex flex-col gap-8`}>
        <div data-gallery-sample="screen-denied"><RemoteScreenCard botId="wren" view={deniedView} /></div>
        <div data-gallery-sample="screen-read-only"><RemoteScreenCard botId="wren" view={readOnlyView} /></div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);