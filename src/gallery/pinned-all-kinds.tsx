/** Isolated gallery for headless screenshots of the card pinned over the
 * composer with every kind of item and every topic (#3438). Not shipped in
 * the app. ?lang=<code>&skin=<id>&case=one|two&width=1440|390
 * one: a question from work another bot handed over, as the conversation
 * receives it (the hand-off's card and the parked work's input request).
 * two: the same, plus a choice question asked two days earlier in the
 * previous topic of the one conversation.
 * approval: the same, plus an approval asked two days earlier in the
 * previous topic, decided from the pinned card in that topic.
 * offer (#3512): only the offer card « Garder le brief du jour ? » the bot
 * posted on its own, two days earlier, in the previous topic.
 * unknown (#3543): the same as one, plus an item of a kind this app does
 * not know, in a conversation it has not loaded: its text, and its
 * conversation opens. The pinned row draws the server's items
 * (GET /api/approvals?waiting=1), built here as the server serves them.
 * form (#4440): only a routine run's form the server lists with no choice
 * (options [], freeText, skippable): the field in words and the skip.
 * form now carries the widget row the conversation draws (a checklist with
 * its two actions): the pinned card draws it, never words and a text box.
 * qchecklist | qform | qchoice: a question card of that kind, pinned.
 * qfacts (#10167): an ask_choice question that holds no turn, with the
 * bot's facts and each option's detail, pinned on its OptionCard.
 * qfailed (#10167): a multi-select question; with &fail=1 the store answers
 * every send with an error, so the card draws its failure line and keeps
 * the checked picks.
 * qsteps (#10167): a two-step form whose rows name no chip label; the step
 * chips and the wizard's hint are its subject.
 * asked (D-20261210-019): the conversation of the bot that handed the work
 * over (Kiro), when both bots are the same person's: the parked work's
 * input request alone, answered in place, and pinned.
 * Every action is recorded in window.__decisions. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ComposerPendingStrip } from "../components/Composer.tsx-parts/ComposerPendingStrip";
import { usePinnedWaiting } from "../components/Composer.tsx-parts/PinnedWaitingCard";
import { AttentionCard } from "../components/AttentionCard";
import { ApprovalCard } from "../components/ApprovalCard";
import { InputRequestCard } from "../components/InputRequestCard";
import { QuestionCard } from "../components/QuestionCard";
import { TopicDivider } from "../components/ChatView.tsx-parts/stream";
import { CHAT_BUBBLE_WIDTH_CLASS } from "../lib/chat-bubble-width";
import { loadLocale, t } from "../lib/i18n";
import * as pending from "../lib/pending-question";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type Bot, type Message, type useStore } from "../state/store";
import type { ServedWaitingItem } from "../../shared/waiting-items";
import { OptionCard } from "../components/OptionCard";
import { parseAskChoiceInput } from "../../shared/options-card";
import { GOOD_TIME_CARD } from "../../shared/card-rules.fixtures";
import { parseWidgetInput } from "../../shared/widget";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "fr";
await loadLocale(lang);
const which = params.get("case") ?? "one";
const width = Number(params.get("width") ?? 1440);

declare global {
  interface Window { __decisions: unknown[] }
}
window.__decisions = [];

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/api/")) {
    window.__decisions.push({ url, body: init?.body });
    return json({});
  }
  return realFetch(input, init);
};

const DAY = 86_400_000;
const now = Date.now();
const fr = lang === "fr";
const orla = { id: "bot-orla", name: "Orla", color: "violet", threadId: "thread-main", messages: [], tasks: [] } as unknown as Bot;
const kiro = { id: "bot-kiro", name: "Kiro", color: "blue", threadId: "thread-main", messages: [], tasks: [] } as unknown as Bot;
// the conversation's bot: Kiro's own when it handed the work over (asked)
const bot = which === "asked" ? kiro : orla;
// #10167: &fail=1 answers every send with an error, so a card draws its
// failure line and keeps its picks (question.answerFailed)
const failAnswers = params.get("fail") === "1";
const store = {
  state: { bots: [orla, kiro], instances: [], groups: [], routines: [] },
  dispatch: (action: unknown) => {
    window.__decisions.push(action);
    const withError = action as { onError?: (why: string) => void } | null;
    if (failAnswers && typeof withError?.onError === "function") withError.onError("gallery: the answer did not go through");
  },
  flushBotPatches: async () => null,
} as unknown as ReturnType<typeof useStore>;

const QUESTION = fr ? "Quel site je migre en premier : le siège ou l'entrepôt ?" : "Which site do I migrate first: the head office or the warehouse?";
const handoff = {
  id: "attention-1", role: "bot", kind: "text", at: now - 40 * 60_000, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  attention: { kind: "question", botId: bot.id, botName: bot.name, threadId: "work-1", sourceMessageId: "src-1", openedBy: { botId: "bot-kiro", name: "Kiro" }, items: [{ text: QUESTION }] },
} as unknown as Message;
const inputRequest = {
  id: "input-1", role: "bot", kind: "activity", at: now - 39 * 60_000, text: "", from: { botId: orla.id, name: orla.name, color: "violet" },
  tool: { name: `Orla needs your input: ${QUESTION}`, ok: true },
  inputRequest: { botId: orla.id, threadId: "work-1", botName: orla.name, title: fr ? "Travail d'équipe" : "Teammate work", question: QUESTION },
} as unknown as Message;
const oldChoice = {
  id: "old-q", role: "bot", kind: "options", at: now - 2 * DAY, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  card: {
    title: "", subtitle: "", options: [], requestId: "req-old-q", requestType: "question",
    questionRequest: { version: 1, questions: [{ question: fr ? "Je garde les deux copies de sauvegarde ?" : "Do I keep both backup copies?", options: (fr ? ["Oui, garde les deux", "Non, juste la plus récente"] : ["Yes, keep both", "No, only the newest"]).map((label) => ({ label })) }] },
  },
} as unknown as Message;

const oldApproval = {
  id: "old-ap", role: "bot", kind: "options", at: now - 2 * DAY, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  card: {
    title: fr ? "Approbation requise" : "Approval needed", subtitle: "ls -la ~/backups", toolInput: JSON.stringify({ command: "ls -la ~/backups" }),
    options: ["Allow", "Deny"], requestId: "req-old-ap", tool: "Bash", allowSession: true,
  },
} as unknown as Message;

const briefOffer = {
  id: "old-offer", role: "bot", kind: "options", at: now - 2 * DAY, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  card: fr
    ? { title: "Garder le brief du jour ?", subtitle: "Le brief du jour était actif par défaut, sans que tu l'aies choisi : je l'ai arrêté. Si tu dis oui, je te l'envoie chaque jour à 8 h 00, comme une de mes routines, que tu peux mettre en pause, modifier ou supprimer.", options: ["Oui", "Pas maintenant"], proactiveProposal: { id: "proposal-brief" } }
    : { title: "Keep today's brief?", subtitle: "Today's brief was on by default, without you choosing it: I stopped it. If you say yes, I send it to you every day at 08:00, as one of my routines, which you can pause, edit or delete.", options: ["Yes", "Not now"], proactiveProposal: { id: "proposal-brief" } },
} as unknown as Message;

const current = which === "offer" || which === "form" || which === "consent" || which.startsWith("q") ? [] : which === "asked" ? [inputRequest] : [handoff, inputRequest];
const earlier = which === "two" ? [oldChoice] : which === "approval" ? [oldApproval] : which === "offer" ? [briefOffer] : [];
const hidden = pending.inputRequestsDrawnElsewhere(current);

/** One item as the server serves it, with its message. */
function served(message: Message, threadId: string): ServedWaitingItem {
  const words = message.attention?.items[0]?.text ?? message.inputRequest?.question ?? message.card?.questionRequest?.questions[0]?.question ?? message.card?.title ?? "";
  const kind: ServedWaitingItem["kind"] = message.attention || message.inputRequest ? "request" : message.card?.proactiveProposal ? "proposal" : message.card?.questionRequest ? "question" : "approval";
  const id = message.attention || message.inputRequest ? `attention:${message.id}` : message.card?.proactiveProposal ? `proactive:${message.card.proactiveProposal.id}` : message.card?.requestId ?? message.id;
  return {
    id, kind, botId: bot.id, botName: bot.name, threadId, messageId: message.id, at: message.at, ageMs: now - message.at, title: words, text: words, options: [],
    answerWith: "text", freeText: true, skippable: true, message, ...(message.card?.proactiveProposal ? { proactiveId: message.card.proactiveProposal.id } : {}),
  };
}

const unknownItem: ServedWaitingItem = {
  id: "later-kind:1", kind: "checklist" as unknown as ServedWaitingItem["kind"], botId: bot.id, botName: bot.name, threadId: "thread-elsewhere", messageId: "m-later",
  at: now - 3 * DAY, ageMs: 3 * DAY, options: [], answerWith: "text", freeText: true, skippable: true,
  title: fr ? "Signer la liste de vérification de la mise en production" : "Sign the release checklist",
  text: fr ? "Signer la liste de vérification de la mise en production\n\nIl reste trois points : les sauvegardes, le DNS et l'avis aux clients." : "Sign the release checklist\n\nThree points are left: the backups, the DNS and the customer notice.",
};

// #4440: a routine run's form, as the server lists it, with the widget row
// the conversation draws: a checklist and its two actions
const checklistTree = parseWidgetInput({
  type: "Card", title: fr ? "Brouillons de ce soir" : "Tonight's drafts",
  children: [
    { type: "Text", value: fr ? "Ce soir chez Nimbus. Tout est coché. Publier la sélection n'envoie que les brouillons cochés. Passer ce soir ne publie rien." : "Tonight at Nimbus. All checked. Post selected sends only the checked ones. Skip tonight posts nothing." },
    { type: "Checkbox", name: "d1", label: fr ? "Notes de version de Nimbus 2.4" : "Release notes for Nimbus 2.4", defaultChecked: true },
    { type: "Checkbox", name: "d2", label: fr ? "Fil sur la rencontre acme" : "Thread about the acme meetup", defaultChecked: true },
    { type: "Checkbox", name: "d3", label: fr ? "Réponse sur le mode hors ligne" : "Reply about offline mode", defaultChecked: true },
  ],
  confirm: { label: fr ? "Publier la sélection" : "Post selected", action: { type: "drafts.post" } },
  cancel: { label: fr ? "Passer ce soir" : "Skip tonight", action: { type: "drafts.skip" } },
});
if (!checklistTree.ok) throw new Error(checklistTree.error);
const formItem: ServedWaitingItem = {
  id: "form:m-form", kind: "form", botId: bot.id, botName: bot.name, threadId: "thread-main", messageId: "m-form",
  at: now - 11 * 3_600_000, ageMs: 11 * 3_600_000, options: [], answerWith: "text", freeText: true, skippable: true,
  routineName: fr ? "Brouillons du soir" : "Evening drafts",
  title: fr ? "Brouillons de ce soir" : "Tonight's drafts",
  text: fr ? "Brouillons de ce soir\n\nTrois brouillons sont prêts. Coche ceux à publier, puis « Publier la sélection » ou « Passer ce soir »." : "Tonight's drafts\n\nThree drafts are ready. Check the ones to post, then \"Post selected\" or \"Skip tonight\".",
  message: { id: "m-form", role: "bot", kind: "widget", at: now - 11 * 3_600_000, text: fr ? "Brouillons de ce soir" : "Tonight's drafts", widget: { v: 1, root: checklistTree.value } },
};

// #10167: a meeting's consent request, as the server lists it (an approval
// kind, answered on its own card): the pinned card draws it with its buttons
const consentMessage = which === "consent" ? ({
  id: "m-consent", role: "bot", kind: "options", at: now - 600_000, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  card: fr
    ? { title: "Rejoindre la réunion", subtitle: "Standup d'équipe", options: ["Rejoindre et prendre des notes", "Pas cette fois"], requestId: "req-consent", tool: "join_meeting", meetingRequest: { requestId: "req-consent", botId: bot.id, threadId: "thread-main", provider: "google-meet", url: "https://meet.example/abc-def-ghi", code: "abc-def-ghi", displayName: "Orla", reason: "Pour prendre des notes du standup.", supported: true, status: "pending" } }
    : { title: "Join the meeting", subtitle: "Team standup", options: ["Join and take notes", "Not this time"], requestId: "req-consent", tool: "join_meeting", meetingRequest: { requestId: "req-consent", botId: bot.id, threadId: "thread-main", provider: "google-meet", url: "https://meet.example/abc-def-ghi", code: "abc-def-ghi", displayName: "Orla", reason: "To take notes at the standup.", supported: true, status: "pending" } },
} as unknown as Message) : undefined;

// #10167: questions of the capture cases, as ask_choice questions (no
// questionRequest parse: these rows carry what the case is about)
const askExtra: Record<string, unknown[]> = {
  qchoice: [{ question: fr ? "Je mets en pause les deux webhooks ?" : "Do I pause the two webhooks?", options: [{ label: "Pause" }, { label: fr ? "Garder" : "Keep" }] }],
  qfailed: [{ question: fr ? "Quels checks je lance avant la fusion ?" : "Which checks do I run before merging?", multiSelect: true, options: [{ label: "Lint" }, { label: fr ? "Tests unitaires" : "Unit tests" }] }],
  qsteps: [
    { question: fr ? "Quelle salle ?" : "Which room?", kind: "choice", options: [{ label: fr ? "Nord" : "North" }, { label: fr ? "Sud" : "South" }] },
    { question: fr ? "À quelle heure ?" : "At what time?", kind: "choice", options: [{ label: "9 h 00" }, { label: "10 h 00" }] },
  ],
};

// #10167: a question that holds no turn (no requestId, no questionRequest):
// the pinned card draws it as its OptionCard, with the facts and the details
const factsMessage = which === "qfacts" ? ({
  id: "m-facts", role: "bot", kind: "options", at: now - 600_000, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  card: {
    title: fr ? "Choisis une région" : "Pick a region",
    subtitle: fr ? "Où doit vivre le seau des brouillons ?" : "Where should the drafts bucket live?",
    options: ["us-east-1", "eu-west-1"],
    details: [fr ? "La région la moins chère" : "The cheapest region", fr ? "La plus proche de toi" : "The closest one to you"],
    facts: [
      { label: fr ? "Budget" : "Budget", value: "120 USD" },
      { label: fr ? "Latence" : "Latency", value: "40 ms" },
    ],
    requestType: "question",
  },
} as unknown as Message) : undefined;
const factsItem: ServedWaitingItem | undefined = factsMessage && {
  id: "facts:m-facts", kind: "question", botId: bot.id, botName: bot.name, threadId: "thread-main", messageId: "m-facts",
  at: now - 600_000, ageMs: 600_000, options: [], answerWith: "text", freeText: true, skippable: true,
  title: (factsMessage.card as { title: string }).title, text: "", message: factsMessage,
};

// a question card of a given kind, pinned
const askKinds: Record<string, unknown> = {
  qchoice: { question: fr ? "Je mets en pause les deux webhooks ?" : "Do I pause the two webhooks?", options: [{ label: "Pause" }, { label: fr ? "Garder" : "Keep" }] },
  qform: GOOD_TIME_CARD,
  qchecklist: { title: fr ? "Brouillons à publier ce soir" : "Drafts to post tonight", question: fr ? "Décoche ceux que tu ne veux pas publier." : "Uncheck any you do not want posted.",
    items: [{ label: fr ? "Notes de version de Nimbus 2.4" : "Release notes for Nimbus 2.4" }, { label: fr ? "Fil sur la rencontre acme" : "Thread about the acme meetup" }, { label: fr ? "Réponse sur le mode hors ligne" : "Reply about offline mode" }],
    actions: [fr ? "Publier la sélection" : "Post selected", fr ? "Passer ce soir" : "Skip tonight"] },
};
const askParsed = askExtra[which]
  ? { ok: true as const, value: { questions: askExtra[which] as never } }
  : askKinds[which] ? parseAskChoiceInput(askKinds[which]) : undefined;
const askMessage = askParsed?.ok && "value" in askParsed ? ({
  id: "m-ask", role: "bot", kind: "options", at: now - 600_000, text: "", from: { botId: bot.id, name: bot.name, color: "violet" },
  card: { title: (askKinds[which] as { title?: string } | undefined)?.title ?? "", subtitle: "", options: [], requestId: "req-ask", requestType: "question", questionRequest: { version: 1, questions: askParsed.value.questions } },
} as unknown as Message) : undefined;

// the hand-off's card and its input request are one ask: one item
const servedItems: ServedWaitingItem[] = [
  ...earlier.map((message) => served(message, "topic-1")),
  ...current.filter((message) => !hidden.has(message.id)).map((message) => served(message, "thread-main")),
  ...(which === "unknown" ? [unknownItem] : []),
  ...(which === "form" ? [formItem] : []),
  ...(consentMessage ? [served(consentMessage, "thread-main")] : []),
  ...(factsItem ? [factsItem] : []),
  ...(askMessage ? [served(askMessage, "thread-main")] : []),
].sort((x, y) => x.at - y.at);

function Bubble({ children }: { children: string }) {
  return <div className={`rounded-[18px] bg-card px-3 py-[7px] text-[13px] leading-5 text-ink ${CHAT_BUBBLE_WIDTH_CLASS.fit}`}>{children}</div>;
}

function Gallery() {
  const pinned = usePinnedWaiting(servedItems, "thread-main", current);
  const narrow = width < 600;
  return (
    <div data-shot="chat" className="flex flex-col bg-canvas text-ink" style={{ width, minHeight: narrow ? 760 : 640 }}>
      <div className={`mx-auto flex w-full flex-1 flex-col justify-end gap-3 ${narrow ? "px-3 pt-4" : "max-w-[760px] px-6 pt-6"}`}>
        {earlier.length > 0 && (
          <>
            <Bubble>{fr ? "Orla : la sauvegarde de nuit a deux copies complètes." : "Orla: the nightly backup has two full copies."}</Bubble>
            {which === "approval"
              ? <div className={CHAT_BUBBLE_WIDTH_CLASS.fit}><ApprovalCard threadId="example" bot={bot} message={oldApproval} /></div>
              : which === "offer"
                ? <div className={CHAT_BUBBLE_WIDTH_CLASS.fit}><OptionCard botId={bot.id} threadId="topic-1" message={briefOffer} /></div>
                : <div className={CHAT_BUBBLE_WIDTH_CLASS.fit}><QuestionCard threadId="topic-1" bot={{ id: bot.id, name: bot.name }} message={oldChoice} /></div>}
            <TopicDivider task={{ threadId: "thread-main", title: fr ? "Migration" : "Migration", createdAt: now - DAY }} />
          </>
        )}
        {which === "consent" ? (
          <Bubble>{fr ? "Orla : je veux prendre des notes au standup." : "Orla: I would like to take notes at the standup."}</Bubble>
        ) : which === "qfacts" ? (
          <Bubble>{fr ? "Orla : il me faut une région pour le seau des brouillons." : "Orla: I need a region for the drafts bucket."}</Bubble>
        ) : which === "qfailed" ? (
          <Bubble>{fr ? "Orla : je liste les checks avant de fusionner." : "Orla: I list the checks before merging."}</Bubble>
        ) : which === "qsteps" ? (
          <Bubble>{fr ? "Orla : deux réponses pour réserver la salle." : "Orla: two answers to book the room."}</Bubble>
        ) : which === "form" || which.startsWith("q") ? (
          <Bubble>{fr ? "Orla : la routine du soir a préparé tes brouillons." : "Orla: the evening routine prepared your drafts."}</Bubble>
        ) : which === "offer" ? (
          <Bubble>{fr ? "Orla : la migration du siège est terminée." : "Orla: the head office migration is done."}</Bubble>
        ) : which === "asked" ? (
          <>
            <Bubble>{fr ? "Kiro : j'ai confié la migration à Orla." : "Kiro: I handed the migration to Orla."}</Bubble>
            <InputRequestCard message={inputRequest} threadId="thread-main" conversationBotId={kiro.id} />
          </>
        ) : (
          <>
            <Bubble>{fr ? "Orla : Kiro m'a passé la migration, il reste une décision pour toi." : "Orla: Kiro handed me the migration, one decision is left for you."}</Bubble>
            <AttentionCard card={handoff.attention!} bot={bot} onReply={async () => undefined} />
            {!hidden.has(inputRequest.id) && <InputRequestCard message={inputRequest} threadId="thread-main" />}
          </>
        )}
        <div className="h-10" />
      </div>
      <div data-composer-dock className={`mx-auto w-full ${narrow ? "px-3 pb-3" : "max-w-[760px] px-6 pb-6"}`}>
        <ComposerPendingStrip bot={bot} pinned={pinned} threadId="thread-main" storeBots={[orla, kiro]} approvalBotFor={() => bot} onCancelTurn={() => window.__decisions.push({ type: "cancelTurn" })} />
        <div className="rounded-2xl border border-hairline bg-card px-4 py-3 text-[14px] text-ink-secondary">
          {t("composer.placeholder.bot", { name: bot.name })}
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode><BotEditorStore value={store}><Gallery /></BotEditorStore></StrictMode>,
);
