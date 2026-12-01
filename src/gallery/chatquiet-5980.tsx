/** Isolated gallery for headless screenshots of #5980 (D-20261130-040,
 * D-20261130-041): before shows the red extra-usage refusal block and the
 * grey server-environment wait line; after shows the same turn answered on
 * a plan-included model with neither line in the chat. Not shipped.
 * ?skin=<id>&lang=<code>&mode=before|after */
import { Info } from "lucide-react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ErrorRow } from "../components/ChatView";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const before = params.get("mode") === "before";
const fr = (params.get("lang") ?? "en").startsWith("fr");

const CREDITS =
  "Claude refused this turn because this model runs on extra usage for your account, and those credits are used up. " +
  "Your plan's own usage is not affected: switch this bot to a model your plan includes, or add extra usage in your Claude account.";

const INTERRUPTED = fr
  ? "Le tour attendait l'environnement serveur depuis 22 h 54 et s'est terminé avant qu'il soit prêt."
  : "The turn waited for the server environment from 10:54 PM and ended before it was ready.";

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className="w-fit max-w-[78%] rounded-[18px] bg-bubble-user px-3 py-[7px] text-[13px] leading-5 text-ink">{text}</div>
    </div>
  );
}

function BotBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-start">
      <div className="w-fit max-w-[94%] rounded-[18px] bg-bubble-bot px-3 py-[7px] text-[13px] leading-5 text-ink">{text}</div>
    </div>
  );
}

function GreyNotice({ text }: { text: string }) {
  return (
    <div role="status" className="flex w-fit max-w-full items-start gap-2 rounded-xl border border-hairline/40 bg-panel px-3 py-2 text-[13px] text-ink-secondary">
      <Info size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span className="min-w-0 break-words">{text}</span>
    </div>
  );
}

function Gallery() {
  const ask = fr ? "Résume le dernier ticket." : "Summarize the latest ticket.";
  const answer = fr
    ? "Le ticket #4821 est ouvert depuis hier : l'imprimante du bureau 3 ne répond plus. Un technicien est assigné."
    : "Ticket #4821 has been open since yesterday: the printer on floor 3 no longer responds. A technician is assigned.";
  return (
    <div className="min-h-screen bg-canvas p-6 text-ink">
      <div data-gallery data-shot="chatquiet-5980" className="mx-auto flex max-w-[760px] flex-col gap-3 rounded-2xl bg-app p-5">
        <UserBubble text={ask} />
        {before ? (
          <>
            <ErrorRow message={CREDITS} onRetry={() => {}} />
            <GreyNotice text={INTERRUPTED} />
          </>
        ) : (
          <BotBubble text={answer} />
        )}
        <span className="sr-only">{t("common.close")}</span>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
