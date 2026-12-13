// One bot asks the same question three times, then a move and its reverse.
// The three are one group: the newest stays visible, the older two fold
// under it and none is closed. The move and its reverse are two questions:
// each keeps its own place. Both themes show the same thing.
// Served at /src/gallery/waiting-card-groups.html. ?lang=fr|en&skin=<id>
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DesktopCapabilitiesProvider } from "@/components/DesktopCapabilities";
import { PinnedWaitingCard, usePinnedWaiting } from "@/components/Composer.tsx-parts/PinnedWaitingCard";
import type { ServedWaitingItem } from "../../shared/waiting-items";
import { loadLocale } from "@/lib/i18n";
import { applySkin, type SkinId } from "@/lib/skins";
import { StoreProvider, type Bot, type Message } from "@/state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const FR = params.get("lang") === "fr";
await loadLocale(FR ? "fr" : "en");
applySkin((params.get("skin") ?? "pulsatrix") as SkinId);

// no server behind the page: every app route answers "not here", as on the other preview pages
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.pathname.startsWith("/api/")) return new Response(JSON.stringify({ error: "preview" }), { status: 404, headers: { "content-type": "application/json" } });
  return realFetch(input, init);
};

const BOT = { id: "preview-bot", name: "Atlas", color: "green", soul: "", threadId: "t", messages: [], tasks: [] } as unknown as Bot;

function ask(id: string, at: number, question: string): Message {
  const options = FR ? ["Oui", "Non"] : ["Yes", "No"];
  return {
    id, role: "bot", kind: "options", at, text: "",
    from: { botId: BOT.id, name: BOT.name, color: "green" },
    card: {
      title: "", subtitle: "", options: [], requestId: `req-${id}`, requestType: "question",
      questionRequest: { version: 1, questions: [{ question, options: options.map((label) => ({ label })) }] },
    },
  } as unknown as Message;
}

const SAME = FR ? "Remplacer le gabarit Alpha par le gabarit Beta ?" : "Replace the Alpha template with the Beta template?";
const THERE = FR ? "Déplacer les fichiers de Paris vers Québec ?" : "Move the files from Paris to Québec?";
const BACK = FR ? "Déplacer les fichiers de Québec vers Paris ?" : "Move the files from Québec to Paris?";

const messages = [ask("same-1", 1, SAME), ask("same-2", 2, SAME), ask("same-3", 3, SAME), ask("there", 4, THERE), ask("back", 5, BACK)];

function served(message: Message): ServedWaitingItem {
  return {
    id: message.card?.requestId ?? message.id,
    kind: "question",
    botId: BOT.id,
    botName: BOT.name,
    threadId: "t",
    messageId: message.id,
    at: message.at,
    ageMs: 0,
    title: "",
    text: "",
    options: [],
    answerWith: "option",
    freeText: true,
    skippable: true,
    message,
  };
}

function Preview() {
  const pinned = usePinnedWaiting(messages.map(served), "t", messages);
  return (
    <div data-shot="" className="min-h-[720px] bg-app p-8 text-ink">
      <div className="mx-auto w-full max-w-[640px]">
        <PinnedWaitingCard
          pinned={pinned}
          threadId="t"
          bot={BOT}
          botFor={() => BOT}
          nameFor={() => "Atlas"}
          onCancelTurn={() => undefined}
        />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StoreProvider>
      <DesktopCapabilitiesProvider>
        <Preview />
      </DesktopCapabilitiesProvider>
    </StoreProvider>
  </StrictMode>,
);
