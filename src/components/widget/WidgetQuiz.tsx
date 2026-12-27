import { Check, LoaderCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { type Message } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { quizScore, quizView, type QuizRef } from "../../../shared/widget-quiz";
import type { WidgetPayload } from "../../../shared/widget";
import { ASK_PRIMARY_BUTTON, ASK_QUIET_BUTTON } from "../AskCard";
import { QuestionSheet, SheetChoices, SheetNote, sheetKeyHandler } from "../QuestionSheet";
import { newWidgetSendId, sendWidgetAction } from "./widget-send";

/** Right and wrong, as a mark under the row (never colour alone). */
function Mark({ right }: { right: boolean }) {
  const Icon = right ? Check : X;
  return (
    <span className={cn("ms-[41px] mb-1 flex items-center gap-1 text-[12.5px] font-medium", right ? "text-success" : "text-danger")}>
      <Icon size={13} aria-hidden="true" />
      {right ? t("quiz.rightAnswer") : t("quiz.yourAnswer")}
    </span>
  );
}

/** One question at a time. The server grades and keeps the answers (server/widgets/quiz.ts), so what is on
 * screen is always the row's own state: leaving, restarting or another device brings the same question back. */
export function WidgetQuiz({ botId, threadId, messageId, payload, fallback }: {
  botId: string; threadId?: string; messageId: string; payload: WidgetPayload; fallback?: string;
}) {
  const dispatch = useStoreDispatch();
  const view = quizView(payload.root);
  const [pending, setPending] = useState<QuizRef>();
  const [problem, setProblem] = useState<string>();
  const [reviewing, setReviewing] = useState(false);
  const busy = useRef(false);
  const retry = useRef<{ key: string; sendId: string }>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // issue 10168: the button that answered (or moved on) leaves the card, which
  // would drop keyboard focus on the page: the next control of the quiz
  // takes it. Only for a person who was on the quiz when they pressed.
  const box = useRef<HTMLElement | null>(null);
  const hadFocus = useRef(false);
  const step = view?.step;
  const answeredSoFar = view?.answers.length;
  useEffect(() => {
    if (!hadFocus.current) return;
    hadFocus.current = false;
    const active = document.activeElement;
    if (active && active !== document.body && !box.current?.contains(active)) return;
    box.current?.querySelector<HTMLButtonElement>("[data-quiz-next], [data-quiz-review-toggle], [data-ask-choice]:not(:disabled)")?.focus();
  }, [step, answeredSoFar]);
  if (!view) return <p className="whitespace-pre-wrap text-ink">{fallback}</p>;
  const total = view.questions.length;
  const answered = view.answers.length;
  const score = quizScore(view.answers);
  const done = view.step >= total;
  const question = view.questions[view.step]!;
  const given = view.step < answered ? view.answers[view.step] : undefined;

  const send = (ref: QuizRef, values: Record<string, string | boolean>) => {
    if (busy.current) return;
    const key = `${ref}\n${JSON.stringify(values)}`;
    const sendId = retry.current?.key === key ? retry.current.sendId : newWidgetSendId();
    retry.current = { key, sendId };
    busy.current = true;
    setPending(ref);
    setProblem(undefined);
    hadFocus.current = Boolean(box.current?.closest("[data-question-sheet], [data-quiz]")?.contains(document.activeElement));
    void sendWidgetAction({ botId, threadId, messageId, ref, rev: payload.rev ?? 0, values, sendId }).then((result) => {
      busy.current = false;
      if (!mounted.current) return;
      setPending(undefined);
      if (!result.ok) {
        if (result.refused) retry.current = undefined;
        setProblem(result.error ?? t("widget.sendFailed"));
        return;
      }
      retry.current = undefined;
      if (threadId && result.widgetMessage) dispatch({ type: "messagePatched", threadId, message: result.widgetMessage as Message });
    });
  };

  const frame = cn("max-w-[600px] min-w-0 rounded-2xl bg-card text-start");
  const heading = view.title ? <p dir="auto" className="mb-2 break-words text-[12.5px] font-medium text-ink-secondary">{view.title}</p> : null;

  if (done) {
    return (
      <section ref={(node) => { box.current = node; }} data-widget={messageId} data-quiz="done" aria-label={view.title ?? t("quiz.aria")} className={cn(frame, "p-3")}>
        {heading}
        <p role="status" className="text-[15px] font-semibold text-ink">{t("quiz.finalScore", { score, total })}</p>
        <button type="button" onClick={() => setReviewing((open) => !open)} aria-expanded={reviewing} data-quiz-review-toggle=""
          className={cn(ASK_QUIET_BUTTON, "mt-2")}>
          {reviewing ? t("quiz.hideReview") : t("quiz.review")}
        </button>
        {reviewing && (
          <ol data-quiz-review="" className="mt-2 space-y-3">
            {view.questions.map((item, index) => {
              const given = view.answers[index];
              return (
                <li key={index} className="text-[14px] leading-5 text-ink">
                  <p dir="auto" className="break-words font-medium">{index + 1}. {item.question}</p>
                  <p className={cn("mt-0.5 flex items-start gap-1.5 text-[13px]", given?.correct ? "text-success" : "text-danger")}>
                    {given?.correct ? <Check size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> : <X size={13} className="mt-0.5 shrink-0" aria-hidden="true" />}
                    <span dir="auto" className="min-w-0 break-words">{t("quiz.yourAnswerWas", { answer: given ? item.options[given.choice] ?? "" : "" })}</span>
                  </p>
                  {given && !given.correct && <p dir="auto" className="ms-[19px] break-words text-[13px] text-ink-secondary">{t("quiz.rightWas", { answer: item.options[given.right] ?? "" })}</p>}
                  {given?.explanation && <p dir="auto" className="ms-[19px] break-words text-[13px] text-ink-secondary">{given.explanation}</p>}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    );
  }

  const choices = question.options.map((label, index) => ({ label, id: String(index) }));
  const verdict = (id: string) => given && (id === String(given.right) ? "right" : id === String(given.choice) ? "wrong" : undefined);
  const last = view.step === total - 1;
  return (
    <QuestionSheet
      ariaLabel={view.title ?? t("quiz.aria")}
      title={<span data-quiz-question="">{question.question}</span>}
      meta={t("quiz.progress", { n: view.step + 1, total })}
      settled={given !== undefined}
      onKeyDown={given || pending ? undefined : sheetKeyHandler(choices.length, (index) => send("answer", { question: String(view.step), choice: String(index) }))}
    >
      <div ref={(node) => { box.current = node; }} data-widget={messageId} data-quiz="question" data-quiz-state={given ? "answered" : "open"} aria-busy={pending !== undefined || undefined}>
        {heading}
        <SheetChoices
          choices={choices}
          picked={given ? [String(given.choice)] : []}
          settled={given !== undefined}
          disabled={pending !== undefined}
          ariaLabel={question.question}
          verdict={verdict}
          after={(id) => { const mark = verdict(id); return mark && <Mark right={mark === "right"} />; }}
          onPick={(id) => send("answer", { question: String(view.step), choice: id })}
        />
        {given && (
          <>
            <SheetNote closed={!given.correct}>{given.correct ? t("quiz.correct") : t("quiz.incorrect", { answer: question.options[given.right] ?? "" })}</SheetNote>
            {given.explanation && <p dir="auto" className="mt-1.5 break-words text-[13px] leading-snug text-ink-secondary">{given.explanation}</p>}
            <div className="mt-3 flex items-center gap-2">
              <p role="status" data-quiz-score="" className="text-[13px] tabular-nums text-ink-secondary">{t("quiz.score", { score, answered })}</p>
              <button type="button" data-quiz-next="" disabled={pending !== undefined} onClick={() => send("next", { question: String(view.step) })}
                className={cn(ASK_PRIMARY_BUTTON, "ms-auto")}>
                {pending === "next" && <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />}
                {last ? t("quiz.results") : t("quiz.next")}
              </button>
            </div>
          </>
        )}
        {problem && <p role="alert" className="mt-2 break-words text-[13px] text-danger">{problem}</p>}
      </div>
    </QuestionSheet>
  );
}
