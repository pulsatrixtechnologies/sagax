/** Isolated gallery for the sign-in refusal screen's reason line (#10407):
 * the real PairPage with pairingScreenReason for a browser the server
 * answers 401 with code sign_in_required. Not shipped in the app.
 * Captured by scripts/capture/french-leftovers-10407.mjs.
 * ?skin=<id>&lang=<code> */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PairPage } from "../pair/PairPage";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { pairingScreenReason, type SessionState } from "../lib/session";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");

// the server's raw 401 line for a browser without the owner capability
// (server/auth/request-auth.ts, BROWSER_SIGN_IN)
const RAW_401 =
  "unauthorized: this browser is not signed in. Open the sign-in link that openmausbot serve or openmausbot pair prints on this computer, or pair it with a code from Settings → Remote access";
const session: SessionState = { kind: "unauthenticated", error: RAW_401, code: "sign_in_required" };

// No server here: loads never answer, so the screen stays as handed.
window.fetch = () => new Promise<Response>(() => {});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PairPage initialCode={null} reason={pairingScreenReason(session)} />
  </StrictMode>,
);