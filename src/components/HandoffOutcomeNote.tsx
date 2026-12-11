// [M-20261210-002] Under the "Asked by <bot>" line of work that did not
// complete: one quiet line of the same family. For work that expired on a
// question the person never answered, it quotes that question and offers
// one action, Answer now; for a row stored before the outcome was data, it
// shows the stored words as they are.
//
// The question is read from the teammate's work thread, through the route
// the line's name already opens (useSideTranscript): a person who cannot
// read that thread sees neither the question nor the action.
//
// Answering now is the person's own message into that thread, through the
// standard question card (AttentionCard, answerPersonRequest). The work
// already ended as expired and the bot that asked was told so: nothing
// carries this answer back to it, and the card says so in one sentence.
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useSideTranscript } from "@/lib/use-side-transcript";
import { waitingQuestionText } from "@/lib/handoff-outcome-words";
import type { Bot } from "@/state/store";
import { addressedTo } from "../../shared/addressed-to";
import type { HandoffOutcome } from "../../shared/handoff-outcome";
import type { PersonAttentionCard } from "../../shared/person-attention";
import { AttentionCard } from "./AttentionCard";
import { QUIET_LINE, QUIET_LINE_ROW } from "./ConversationLink";
import { answerPersonRequest } from "./InputRequestCard";

type Named = { id: string; name: string };

/** The question the work waited on, once its thread is read: undefined while
 * loading, when the thread cannot be read, or when its message is not there.
 * M-20261211-008: also when it named the bot that asked for the work: that
 * was a request for that bot, never the person's question to answer now. */
function useWaitingQuestion(outcome: HandoffOutcome & { questionMessageId: string }): string | undefined {
  const transcript = useSideTranscript(outcome.threadId);
  if (transcript.failed) return undefined;
  const question = waitingQuestionText(transcript.messages.find((message) => message.id === outcome.questionMessageId));
  return question && !addressedTo(question, outcome.askedBy?.name) ? question : undefined;
}

const NOTE = cn(QUIET_LINE, "min-w-0 max-w-full flex-wrap justify-center gap-y-0.5 text-center");

/** The stored words of an older result, as they are. */
export function HandoffStoredNote({ words }: { words: string }) {
  return (
    <div className={cn(QUIET_LINE_ROW, "-mt-2 pt-0")} data-handoff-outcome-note="stored">
      <div className={NOTE}><span className="min-w-0 break-words">{words}</span></div>
    </div>
  );
}

/** The question that waited, and the one action. */
export function HandoffQuestionNote({ outcome, teammate, onAnswer }: {
  outcome: HandoffOutcome & { questionMessageId: string };
  /** The bot whose work waited: it asked the question. */
  teammate: Named;
  onAnswer: () => void;
}) {
  const question = useWaitingQuestion(outcome);
  if (!question) return null;
  return (
    <div className={cn(QUIET_LINE_ROW, "-mt-2 pt-0")} data-handoff-outcome-note="question">
      <div className={NOTE}>
        <span data-handoff-question="" className="min-w-0 break-words">{t("chat.handoffOutcome.question", { bot: teammate.name, question })}</span>
        <button
          type="button"
          data-handoff-answer-now=""
          aria-label={t("chat.handoffOutcome.answerNowLabel", { bot: teammate.name })}
          onClick={onAnswer}
          className="-mx-1 shrink-0 rounded-full px-1 font-medium text-ink underline-offset-2 hover:bg-raised hover:underline"
        >
          {t("chat.handoffOutcome.answerNow")}
        </button>
      </div>
    </div>
  );
}

/** The question as the standard answerable card, pinned in the work's sheet. */
export function HandoffLateAnswer({ outcome, teammate, asker, bot }: {
  outcome: HandoffOutcome & { questionMessageId: string };
  teammate: Named;
  asker?: Named;
  bot?: Bot;
}) {
  const question = useWaitingQuestion(outcome);
  if (!question) return null;
  const card: PersonAttentionCard = {
    kind: "question",
    botId: teammate.id,
    botName: teammate.name,
    threadId: outcome.threadId,
    sourceMessageId: outcome.questionMessageId,
    items: [{ text: question }],
    ...(asker ? { openedBy: { botId: asker.id, name: asker.name } } : {}),
  };
  return (
    <div data-handoff-late-answer="" className="flex flex-col gap-1.5 pt-2">
      <AttentionCard card={card} bot={bot} embedded onReply={(text) => answerPersonRequest(card, text)} />
      <p data-handoff-late-note="" className="px-1 text-[11.5px] leading-4 text-ink-secondary">
        {asker
          ? t("chat.handoffOutcome.lateAnswerNote", { asker: asker.name, bot: teammate.name })
          : t("chat.handoffOutcome.lateAnswerNoteAlone", { bot: teammate.name })}
      </p>
    </div>
  );
}
