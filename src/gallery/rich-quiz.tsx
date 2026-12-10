import { useState } from "react";
import { WidgetMessage } from "../components/widget/WidgetMessage";
import { BotEditorStore, type Message, type useStore } from "../state/store";
import type { WidgetRoot } from "../../shared/widget";
import { decideQuiz, postQuiz, stripQuizKey } from "../../server/widgets/quiz";

const french = new URLSearchParams(location.search).get("lang") === "fr";

const QUESTIONS = french
  ? [
    { question: "Quelle planète est la plus proche du soleil ?", options: ["Mercure", "Vénus", "La Terre", "Mars"], answer: 0, explanation: "Mercure tourne à environ 58 millions de kilomètres du soleil." },
    { question: "Combien de minutes compte une heure ?", options: ["30", "60", "100"], answer: 1 },
    { question: "Quel océan est le plus grand ?", options: ["L’Atlantique", "L’Arctique", "Le Pacifique", "L’océan Indien"], answer: 2, explanation: "Le Pacifique couvre à lui seul près d’un tiers de la surface du globe." },
  ]
  : [
    { question: "Which planet is closest to the sun?", options: ["Mercury", "Venus", "Earth", "Mars"], answer: 0, explanation: "Mercury orbits about 58 million kilometres from the sun." },
    { question: "How many minutes are in an hour?", options: ["30", "60", "100"], answer: 1 },
    { question: "Which ocean is the largest?", options: ["Atlantic", "Arctic", "Pacific", "Indian"], answer: 2, explanation: "The Pacific alone covers nearly a third of the globe." },
  ];
const TITLE = french ? "Quiz de culture générale" : "General knowledge quiz";

/** The real server code, on an in-memory conversation: what the gallery shows is what the server stores. */
function memory() {
  const rows: Message[] = [];
  const store = {
    messagesFor: () => rows,
    groupByThread: () => undefined,
    appendMessage: (_thread: string, row: Omit<Message, "id" | "at">) => { const made = { ...row, id: `quiz-${rows.length}`, at: 0 } as Message; rows.push(made); return made; },
    patchMessage: (_thread: string, id: string, patch: Partial<Message>) => {
      const at = rows.findIndex((row) => row.id === id);
      if (at < 0) return null;
      rows[at] = { ...rows[at]!, ...patch };
      return rows[at]!;
    },
  };
  const posted = postQuiz({ store, threadId: "gallery", root: { type: "Card", presentation: "quiz", title: TITLE, questions: QUESTIONS } as unknown as WidgetRoot, french });
  if (!posted.ok) throw new Error(posted.error);
  const id = posted.messageId;
  const press = (ref: "answer" | "next", values: Record<string, unknown>, sendId?: string) => {
    const message = rows.find((row) => row.id === id)!;
    const decision = decideQuiz({ store, threadId: "gallery", message, ref, values, sendId });
    if (!decision.ok) throw new Error(decision.error);
    return stripQuizKey(decision.message);
  };
  return { id, press, current: () => stripQuizKey(rows.find((row) => row.id === id)!) };
}

/** A quiz taken as far as `moves` says: an answer is its option index, "n" is Next. */
function taken(moves: (number | "n")[]): Message {
  const quiz = memory();
  let step = 0;
  for (const move of moves) quiz.press(move === "n" ? "next" : "answer", move === "n" ? { question: step++ } : { question: step, choice: move });
  return quiz.current();
}

const STATES: { name: string; label: string; message: Message }[] = [
  { name: "question", label: french ? "Une question, sans réponse" : "A question, not answered", message: taken([]) },
  { name: "right", label: french ? "Bonne réponse : correction, score et Suivant" : "Right answer: correction, score and Next", message: taken([0]) },
  { name: "wrong", label: french ? "Mauvaise réponse, avec explication" : "Wrong answer, with the explanation", message: taken([0, "n", 0, "n", 0]) },
  { name: "last", label: french ? "Dernière question répondue" : "Last question answered", message: taken([0, "n", 1, "n", 2]) },
  { name: "done", label: french ? "Score final" : "Final score", message: taken([0, "n", 0, "n", 2, "n"]) },
];

function Live() {
  const [quiz] = useState(memory);
  const [message, setMessage] = useState<Message>(quiz.current());
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.pathname === "/api/bots/gallery/messages" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      if (body.widgetAction?.messageId === quiz.id) {
        try {
          return Response.json({ ok: true, threadId: "gallery", widgetMessage: quiz.press(body.widgetAction.ref, body.widgetAction.values, body.sendId) });
        } catch (error) {
          return Response.json({ error: (error as Error).message }, { status: 409 });
        }
      }
    }
    return realFetch(input, init);
  };
  const store = {
    state: { bots: [] },
    dispatch: (action: { type: string; message?: Message }) => { if (action.type === "messagePatched" && action.message) setMessage(action.message); },
    flushBotPatches: async () => null,
  } as unknown as ReturnType<typeof useStore>;
  return <BotEditorStore value={store}><div data-gallery-quiz-live><WidgetMessage botId="gallery" threadId="gallery" message={message} /></div></BotEditorStore>;
}

const store = { state: { bots: [] }, dispatch: () => {}, flushBotPatches: async () => null } as unknown as ReturnType<typeof useStore>;

export function QuizGallery() {
  return (
    <div className="bg-app px-4 py-8 text-ink">
      <div className="mx-auto max-w-[622px] space-y-6 p-3">
        <section className="space-y-2"><h2 className="text-[12.5px] font-medium text-ink-secondary">{french ? "À essayer" : "Try it"}</h2><Live /></section>
        <BotEditorStore value={store}>
          {STATES.map((state) => (
            <section key={state.name} data-gallery-quiz={state.name} className="space-y-2">
              <h2 className="text-[12.5px] font-medium text-ink-secondary">{state.label}</h2>
              <WidgetMessage botId="gallery" threadId="gallery" message={state.message} />
            </section>
          ))}
        </BotEditorStore>
      </div>
    </div>
  );
}
