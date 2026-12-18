/** Isolated gallery for headless screenshots of the one lookup line under
 * the address field of the connect form (mockup A, D-20261215-025): the
 * real ConnectServerWizard card with a stubbed desktop, so each state of
 * the typed address's lookup draws without a server anywhere. ?state=
 * searching|found|notFound|invalid answers the stub, &skin=<id> &lang=<code>
 * as the other settings galleries. Not shipped in the app.
 * (scripts/capture/server-lookup-line.mjs) */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { ConnectServerWizard } from "../components/ConnectServerWizard";
import { loadLocale } from "../lib/i18n";
import type { ServerAddressLookup } from "../lib/server-address-lookup";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");

const states: Record<string, ServerAddressLookup> = {
  found: { state: "found", name: "Maison", version: "0.8.205" },
  notFound: { state: "notFound" },
  invalid: { state: "invalid", key: "httpPublic", problem: "http:// works only on your own network (a private address, a .local, .home.arpa or .ts.net name, or a name with no dot). Use https:// for this server." },
};
const state = params.get("state") ?? "found";
// "searching" never answers: the wheel keeps turning for the shot
const lookupAddress = state === "searching"
  ? () => new Promise<ServerAddressLookup>(() => {})
  : async () => states[state] ?? states.found!;

// one server target only, as an active remote client leaves it (the test's
// stub), so the card draws the connect form straight away
const ogb = ((window as { ogb?: Record<string, unknown> }).ogb ??= {});
ogb.environments = { lookupAddress, addFromLink: async () => true };
ogb.remoteClient = { active: true };

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <main className="min-h-screen bg-app px-10 py-8" data-gallery-lookup-line={state}>
      <div className="max-w-[760px]">
        <ConnectServerWizard defaultOpen />
      </div>
    </main>
  </StrictMode>,
);