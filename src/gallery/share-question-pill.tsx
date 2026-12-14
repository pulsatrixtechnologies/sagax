/** Headless gallery for the chat-header share pill and the question card's
 * "Something else" row. Invented names only. Not part of the packaged app.
 * ?lang=en|fr&skin=daylight|pulsatrix&open=0 leaves the share window closed. */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { ShareBotButton } from "@/components/bot-profile/ShareBotButton";
import { QuestionCard } from "@/components/QuestionCard";
import { loadLocale, t } from "@/lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "@/lib/skins";
import { BotEditorStore, type Bot, type Message, type useStore } from "@/state/store";
import "@/styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : "daylight");
await loadLocale(params.get("lang") === "en" ? "en" : "fr");

const bot = {
  id: "bot-nimbus",
  name: "Nimbus",
  color: "blue",
  threadId: "thread-1",
  ownerUserId: "local-owner",
} as unknown as Bot;

const questions = params.get("lang") === "en"
  ? [{ question: "What should Nimbus help with first?", header: "First", options: [{ label: "Mail" }, { label: "Calendar" }, { label: "Notes" }] }]
  : [{ question: "Par quoi Nimbus devrait commencer?", header: "D'abord", options: [{ label: "Courriel" }, { label: "Calendrier" }, { label: "Notes" }] }];

const message = {
  id: "m-ask",
  role: "bot",
  kind: "options",
  at: 1,
  card: {
    title: "",
    subtitle: "",
    options: [],
    requestId: "req-ask",
    requestType: "question",
    questionRequest: { version: 1, questions },
  },
} as unknown as Message;

const store = {
  state: {
    bots: [bot],
    instances: [],
    groups: [],
    routines: [],
    config: { profile: { name: "Alice Example", email: "alice@example.test" }, viewer: { principalId: "local-owner", name: "Alice Example", email: "alice@example.test" } },
  },
  dispatch: () => {},
  flushBotPatches: async () => null,
} as unknown as ReturnType<typeof useStore>;

function Gallery() {
  const [open, setOpen] = useState(params.get("open") !== "0");
  return (
    <BotEditorStore value={store}>
      <div data-share-question-gallery="" className="min-h-screen bg-app text-ink">
        <div className="mx-auto flex max-w-[880px] flex-col gap-6 px-6 py-8">
          <div className="relative flex h-[52px] items-center justify-center">
            <div className="inline-flex h-10 items-center gap-2 rounded-full bg-circle px-3 text-[14px] shadow-[inset_0_0_0_1px_var(--circle-ring)]">{bot.name}</div>
            <div className="absolute inset-y-0 right-0 flex items-center">
              <ShareBotButton bot={bot} variant="pill" open={open} onOpenChange={setOpen} grants={false} visibility />
            </div>
          </div>
          <QuestionCard threadId="thread-1" bot={{ name: bot.name, id: bot.id }} message={message} />
          <div data-tour="composer">
            <textarea
              readOnly
              placeholder={t("composer.placeholder.question")}
              className="min-h-[72px] w-full rounded-2xl bg-composer px-4 py-3 text-[15px] text-ink"
              aria-label={t("composer.placeholder.question")}
            />
          </div>
        </div>
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
