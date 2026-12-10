// [M-20261210-002] How a teammate's work ended, said in the app's language
// from the record its result row carries (shared/handoff-outcome.ts), never
// from the English sentence the row is named with. One set of words for the
// chat row ("Asked by Wren · expired: no answer from you in 4 h") and the
// sidebar line ("Work for Wren expired: no answer from you in 4 h"), so the
// two can never disagree.
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import type { Message } from "@/state/store";
import { formatDuration } from "@/lib/usage-trace";
import { questionCardTitle } from "@/lib/question-card-title";
import { personAttention } from "../../shared/person-attention";
import { storedHandoffOutcome, type HandoffOutcome, type HandoffOutcomeReason } from "../../shared/handoff-outcome";

const EXPIRED: Partial<Record<HandoffOutcomeReason, LocaleKey>> = {
  question_gone: "chat.handoffOutcome.expired.questionGone",
  never_started: "chat.handoffOutcome.expired.neverStarted",
  not_resumed: "chat.handoffOutcome.expired.notResumed",
};
const FAILED: Partial<Record<HandoffOutcomeReason, LocaleKey>> = {
  stalled: "chat.handoffOutcome.failed.stalled",
  interrupted: "chat.handoffOutcome.failed.interrupted",
  budget: "chat.handoffOutcome.failed.budget",
  provider_error: "chat.handoffOutcome.failed.providerError",
  denied: "chat.handoffOutcome.failed.denied",
  incomplete: "chat.handoffOutcome.failed.incomplete",
};

/** What happened to the work, as the words after the names of its row and
 * after "<bot>'s work for <asker>" in the sidebar. Empty for work that
 * completed: that row reads as it always did. */
export function handoffOutcomeWords(outcome: HandoffOutcome): string {
  if (outcome.status === "completed") return "";
  if (outcome.status === "cancelled") return t("chat.handoffOutcome.cancelled.plain");
  if (outcome.status === "expired") {
    if (outcome.reason === "no_answer") {
      return outcome.waitMs
        ? t("chat.handoffOutcome.expired.noAnswerIn", { duration: formatDuration(outcome.waitMs) })
        : t("chat.handoffOutcome.expired.noAnswer");
    }
    return t((outcome.reason && EXPIRED[outcome.reason]) || "chat.handoffOutcome.expired.plain");
  }
  if (outcome.reason === "refused") return t("chat.handoffOutcome.refused.plain");
  return t((outcome.reason && FAILED[outcome.reason]) || "chat.handoffOutcome.failed.plain");
}

/** The sidebar's line for a result row that carries its record, or
 * undefined for any other row (it keeps its stored words). `worker` is the
 * teammate that did the work, as the row names it; `own` says the line sits
 * on that teammate's own row, whose name is already there: it then says who
 * the work was for, and in the asker's row whose work it was. The outcome
 * comes first after a short subject, so a narrow row still shows it. */
export function handoffOutcomePreview(tool: Message["tool"], worker: string | undefined, own: boolean): string | undefined {
  const outcome = storedHandoffOutcome(tool);
  if (!outcome || outcome.status === "completed") return undefined;
  const words = handoffOutcomeWords(outcome);
  const asker = outcome.askedBy?.name.trim();
  if (own && asker) return t("sidebar.preview.handoffOutcome", { asker, outcome: words });
  return t("sidebar.preview.handoffOutcomeAlone", { bot: worker?.trim() || t("chat.askLine.aTeammate"), outcome: words });
}

/** The question a message of a work thread asked the person: its card's
 * question, else the question its last line ends on. */
export function waitingQuestionText(message: Message | undefined): string | undefined {
  if (!message) return undefined;
  if (message.kind === "options" && message.card) {
    return questionCardTitle(message.card) || message.card.questionRequest?.questions[0]?.question?.trim() || message.card.subtitle?.trim() || undefined;
  }
  const said = message.attention?.kind === "question" ? message.attention : personAttention(message.text);
  const asked = said?.kind === "question" ? said.items.map((item) => item.text.trim()).filter(Boolean) : [];
  return asked.length ? asked.join(" ") : undefined;
}
