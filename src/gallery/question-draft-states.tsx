/** Isolated gallery for headless captures of the question card states of
 * #10167, on the pinned card over the composer, with synthetic data. Not
 * shipped in the app. ?lang=fr|en&skin=<id>&case=multi|set|form&width=390|1440
 * &composer=1 (a composer that hands its words to the card, else a placeholder)
 * Unlike the other card galleries, the store settles the card the way the
 * app does: an answer takes the card off the pinned row, and the send then
 * fails (the device is offline). */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { ComposerPendingStrip } from "../components/Composer.tsx-parts/ComposerPendingStrip";
import { usePinnedWaiting } from "../components/Composer.tsx-parts/PinnedWaitingCard";
import { loadLocale, t } from "../lib/i18n";
import { takeQuestionOtherText } from "../lib/question-other-take";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type Bot, type Message, type useStore } from "../state/store";
import type { AskQuestion } from "../../shared/ask-question";
import type { ServedWaitingItem } from "../../shared/waiting-items";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "fr";
const fr = lang === "fr";
await loadLocale(lang);
const which = params.get("case") ?? "multi";
const width = Number(params.get("width") ?? 1440);

const name = fr ? "Comptabilité du siège" : "Head office accounting";
const bot = { id: "bot-orla", name, color: "violet", threadId: "thread-main", messages: [], tasks: [] } as unknown as Bot;

const options = (labels: string[]) => labels.map((label) => ({ label }));
const checks: AskQuestion = { question: fr ? "Quelles vérifications je lance avant la fusion ?" : "Which checks do I run before merging?", header: fr ? "Vérifs" : "Checks", multiSelect: true, options: options(["Lint", fr ? "Tests unitaires" : "Unit tests", fr ? "Types" : "Types", fr ? "Termes" : "Terms"]) };
const questions: AskQuestion[] = which === "multi" ? [checks]
  : which === "set" ? [checks, { question: fr ? "Quel jour ?" : "Which day?", header: fr ? "Jour" : "Day", multiSelect: true, options: options(fr ? ["Lundi", "Jeudi"] : ["Monday", "Thursday"]) }]
  : (Array.from({ length: 9 }, (_, i) => ({
      question: fr ? `Question ${i + 1} : quelle salle pour la rencontre ${i + 1} ?` : `Question ${i + 1}: which room for meeting ${i + 1}?`,
      header: fr ? `Salle ${i + 1}` : `Room ${i + 1}`,
      kind: "choice",
      options: options(fr ? ["Nord", "Sud"] : ["North", "South"]),
    })) as AskQuestion[]);

const question = {
  id: "m-q", role: "bot", kind: "options", at: Date.now() - 600_000, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  card: { title: fr ? "Réserver les salles" : "Book the rooms", subtitle: "", options: [], requestId: "req-q", requestType: "question", questionRequest: { version: 1, questions } },
} as unknown as Message;
const item: ServedWaitingItem = {
  id: "req-q", kind: "question", botId: bot.id, botName: bot.name, threadId: "thread-main", messageId: "m-q", at: question.at, ageMs: 600_000,
  title: "", text: "", options: [], answerWith: "text", freeText: true, skippable: true, message: question,
};

function Strip({ message }: { message: Message }) {
  const pinned = usePinnedWaiting([item], "thread-main", [message]);
  return <ComposerPendingStrip bot={bot} pinned={pinned} threadId="thread-main" storeBots={[bot]} approvalBotFor={() => bot} onCancelTurn={() => {}} />;
}

/** The composer as the card finds it: Enter hands its words to the question
 * that asked for them. */
function ComposerField() {
  const [text, setText] = useState("");
  return (
    <div data-tour="composer" className="rounded-2xl border border-hairline bg-card px-4 py-3">
      <textarea
        rows={1}
        value={text}
        placeholder={t("composer.placeholder.bot", { name: bot.name })}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey) return;
          event.preventDefault();
          if (takeQuestionOtherText(event.currentTarget, "thread-main", undefined, text)) setText("");
        }}
        className="block w-full resize-none bg-transparent text-[14px] text-ink outline-none"
      />
    </div>
  );
}

function Gallery() {
  const [message, setMessage] = useState(question);
  const store = {
    state: { bots: [bot], instances: [], groups: [], routines: [] },
    dispatch: (action: { type?: string; patch?: object; onError?: (why: string) => void }) => {
      if (action.type === "cardSettled") setMessage((current) => ({ ...current, card: { ...current.card!, ...action.patch } } as Message));
      // the device is offline: the answer comes back refused a moment later
      if (action.type === "decideRequest" && action.onError) setTimeout(() => action.onError!("offline"), 200);
    },
    flushBotPatches: async () => null,
  } as unknown as ReturnType<typeof useStore>;
  const narrow = width < 600;
  return (
    <BotEditorStore value={store}>
      <div data-shot="chat" className="flex flex-col bg-canvas text-ink" style={{ width, minHeight: "100vh" }}>
        <div className={`mx-auto flex w-full flex-1 flex-col justify-end ${narrow ? "px-3 pt-4" : "max-w-[760px] px-6 pt-6"}`} />
        <div data-composer-dock className={`mx-auto w-full ${narrow ? "px-3 pb-3" : "max-w-[760px] px-6 pb-6"}`}>
          <Strip message={message} />
          {params.get("composer") ? <ComposerField /> : <div className="rounded-2xl border border-hairline bg-card px-4 py-3 text-[14px] text-ink-secondary">{t("composer.placeholder.bot", { name: bot.name })}</div>}
        </div>
      </div>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
