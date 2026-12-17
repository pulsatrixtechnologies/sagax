// Isolated verification page for the session card's statistics fold
// (2026-12-16, maquette A): the real RemoteSessionCard with demo numbers.
// Not shipped in the app. ?skin=<id>&lang=<en|fr>
import { createRoot } from "react-dom/client";

import { StoreProvider } from "../state/store";
import { RemoteSessionCard } from "../components/remote-session/RemoteSessionCard";
import { setLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import type { RemoteSessionView } from "../../shared/remote-session";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
setLocale(params.get("lang") === "fr" ? "fr" : "en");

const view: RemoteSessionView = {
  id: "0123456789ab",
  code: "UD6HFH",
  state: "connected",
  os: "windows",
  elevated: true,
  endAt: "2026-12-16T21:15:00.000Z",
  hostname: "POSTE-DEMO",
  osName: "Windows 11 Professionnel",
  user: "exemple\\technicien",
  model: "OptiPlex",
  serial: "SN1",
  cpu: "Intel Core i5",
  ram: "16 Go",
  disk: "120 Go libres sur 476 Go",
  stats: { frames: 4321, bytes: 268435456, fps: 5.9, drops: 12, consents: 2, durationMs: 732_000 },
  suggestions: [],
};

function Fixture() {
  return (
    <div className="w-[520px] bg-app p-8 text-ink">
      <RemoteSessionCard botId="wren" threadId="thread-1" view={view} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StoreProvider><Fixture /></StoreProvider>,
);