// Isolated verification page for the saved-key offer on a pending custom
// secret card (2026-12-18): the card with the link, and the open menu.
// The saved-keys list is served by the capture (page route), never a value.
// Not shipped in the app. ?skin=<id>&lang=<en|fr>
import { createRoot } from "react-dom/client";

import { SecretRequestCard } from "../components/SecretRequestCard";
import { setLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { StoreProvider, type Message } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
setLocale(params.get("lang") === "fr" ? "fr" : "en");

const message: Message = {
  id: "secret-card-demo",
  role: "bot",
  kind: "secret",
  at: 1,
  text: "Provide the webhook secret.",
  secret: {
    target: "customSecret",
    label: "Webhook secret",
    description: "The shop asks the bot to sign every webhook it sends, so the card needs the secret once.",
    placeholder: "Paste the secret",
    helpUrl: "",
    requestKey: "rk-demo",
    delivery: "ref",
    reason: "To sign a webhook.",
  },
};

function Fixture() {
  return (
    <div className="w-[520px] bg-app p-8 text-ink">
      <SecretRequestCard botId="wren" threadId="thread-1" message={message} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StoreProvider><Fixture /></StoreProvider>,
);