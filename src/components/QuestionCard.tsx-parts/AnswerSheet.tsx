// The live sheet of the question card: tabs for a set, the rows of choices,
// the answer field and its send. Drawn only while the card is answerable;
// the answered card keeps its own view in QuestionCard.tsx.
import type { ReactNode, RefObject } from "react";
import { Check } from "lucide-react";
import type { OptionCardData } from "@/state/store";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { whenLabel } from "@/lib/schedule-label";
import { MAX_CUSTOM_ANSWER, type AskQuestion } from "../../../shared/ask-question";
import { ASK_SMALL_PILL } from "../AskCard";
import { AskFactsTable } from "../AskFactsTable";
import { ExpandableText } from "../ExpandableText";
import { TechnicalDetails } from "../ApprovalParts";
import { QuestionSheet, SheetChoices, SheetField, SheetSend, answerFailedLine, sheetKeyHandler, type SheetChoice } from "../QuestionSheet";

/** The tab label: the model's own header, or a number when it gave none. */
export function tabLabel(question: AskQuestion, index: number): string {
  return question.header ?? t("question.tab.numbered", { index: index + 1 });
}

function RememberTarget({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="mt-2 flex cursor-pointer items-center gap-2 px-1 text-[12.5px] text-ink-secondary">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} data-page-target-remember="" className="size-3.5 rounded border-ink/20" />
      <span>{t("pageTarget.alwaysUse")}</span>
    </label>
  );
}

type AnswerSheetProps = {
  sheet: RefObject<HTMLDivElement | null>;
  embedded: boolean;
  /** #4219: a room card addressed to someone else */
  forOther: boolean;
  /** #3471: the skip control, absent when the card has no request */
  skip: (() => void) | undefined;
  title: ReactNode;
  meta?: string;
  choices: SheetChoice[];
  picked: string[];
  choose: (label: string) => void;
  outputOrigin: boolean;
  askTo: OptionCardData["askTo"];
  factsAt: number | undefined;
  questions: AskQuestion[];
  currentIndex: number;
  setActive: (index: number) => void;
  answered: boolean[];
  facts: OptionCardData["facts"];
  questionIsTitle: boolean;
  current: AskQuestion;
  draftId: string | undefined;
  technical?: string;
  multi: boolean;
  freeText: boolean;
  fieldOpen: boolean;
  typed: boolean;
  pinnedFoot: boolean;
  /** How many rows are checked, an answer in words among them, and how many there are. */
  checked: { count: number; total: number };
  fieldValue: string;
  type: (value: string) => void;
  fieldSend: () => void;
  fieldId: string;
  /** the last answer was not taken; in words, why the server refused it */
  failed: boolean | string;
  showSend: boolean;
  complete: boolean;
  submit: () => void;
  showRemember: boolean;
  rememberTarget: boolean;
  setRememberTarget: (checked: boolean) => void;
  single: boolean;
};

export function AnswerSheet({
  sheet,
  embedded,
  forOther,
  skip,
  title,
  meta,
  choices,
  picked,
  choose,
  outputOrigin,
  askTo,
  factsAt,
  questions,
  currentIndex,
  setActive,
  answered,
  facts,
  questionIsTitle,
  current,
  draftId,
  technical,
  multi,
  freeText,
  fieldOpen,
  typed,
  pinnedFoot,
  checked,
  fieldValue,
  type,
  fieldSend,
  fieldId,
  failed,
  showSend,
  complete,
  submit,
  showRemember,
  rememberTarget,
  setRememberTarget,
  single,
}: AnswerSheetProps) {
  return (
    <QuestionSheet
      ref={sheet}
      ariaLabel={t("question.aria.card")}
      title={title}
      meta={meta}
      embedded={embedded}
      onDismiss={forOther ? undefined : skip}
      dismissLabel={t("waitingCard.skipAria")}
      onKeyDown={forOther ? undefined : sheetKeyHandler(choices.length, (index) => choose(choices[index]!.id ?? choices[index]!.label))}
    >
      {outputOrigin && (
        <div className="-mt-1.5 mb-2 text-[12px] text-ink-secondary">{t("question.origin.badge")}</div>
      )}
      {askTo && (
        <div className="-mt-1.5 mb-2 text-[12px] text-ink-secondary" data-ask-to="">{t("question.addressedTo", { name: askTo.name })}</div>
      )}
      {/* #4438: a bot's keyed card describes a state nothing re-checks
          until the bot runs again: it says since when its facts were read */}
      {factsAt !== undefined && (
        <div className="-mt-1.5 mb-2 text-[12px] text-ink-tertiary" data-facts-as-of="">{t("question.factsAsOf", { time: whenLabel(factsAt) })}</div>
      )}

      {!single && (
        <div role="tablist" aria-label={t("question.aria.tabs")} className="-mt-0.5 mb-2 flex flex-wrap items-center gap-1.5">
          {questions.map((question, index) => (
            <button
              key={`${index}-${question.question}`}
              type="button"
              role="tab"
              aria-selected={index === currentIndex}
              onClick={() => setActive(index)}
              className={cn(
                ASK_SMALL_PILL,
                index === currentIndex
                  ? "bg-ink/[0.08] text-ink"
                  : "text-ink-secondary hover:bg-ink/[0.07] hover:text-ink",
              )}
            >
              {answered[index] && <Check size={14} className="text-success" />}
              {tabLabel(question, index)}
            </button>
          ))}
        </div>
      )}

      <AskFactsTable facts={facts} />

      {!questionIsTitle && (
        <ExpandableText text={current.question} markdown draftId={draftId} className="mb-2 text-[13.5px] leading-relaxed text-ink" />
      )}
      {technical && <TechnicalDetails text={technical} />}
      {multi && <div className="-mt-1 mb-2 text-[12px] text-ink-tertiary">{t("question.multiHint")}</div>}

      {forOther ? (
        <>
          <SheetChoices draftId={draftId} choices={current.options} picked={[]} multi={multi} settled ariaLabel={current.question} onPick={() => {}} />
          <div className="mt-2 px-1 text-[12.5px] leading-snug text-ink-secondary" data-ask-waiting-on="">{t("question.waitingOn", { name: askTo!.name })}</div>
        </>
      ) : (
        <SheetChoices draftId={draftId} choices={choices} picked={picked} multi={multi} ariaLabel={current.question} onPick={choose} />
      )}

      {showRemember && <RememberTarget checked={rememberTarget} onChange={setRememberTarget} />}

      {/* #10167: what will be sent stays on screen. The pinned card scrolls, so
          the field stays with the failure and the send at its lower edge, as a
          form's actions do; long words scroll in the field. The box is always
          there: a field being typed in is never drawn anew. */}
      <div data-question-foot="" className={cn(pinnedFoot && "sticky bottom-0 z-10 -mb-1 flow-root bg-composer pb-1 [&_textarea]:max-h-[min(10rem,18dvh)]")}>
        {!forOther && freeText && fieldOpen && (
          <SheetField
            value={fieldValue}
            maxLength={MAX_CUSTOM_ANSWER}
            ariaLabel={current.options.length ? t("question.otherPlaceholder") : current.question}
            placeholder={current.options.length ? t("question.otherPlaceholder") : t("question.answerPlaceholder")}
            canSend={typed}
            sendLabel={single ? t("question.submit") : complete ? t("question.submitAll") : t("question.next")}
            onChange={type}
            onSend={fieldSend}
            className={cn(current.options.length > 0 && "mt-2")}
            fieldId={fieldId}
          />
        )}
        {failed && (
          <div role="alert" className="mt-2 text-[12.5px] leading-snug text-danger">{answerFailedLine(failed)}</div>
        )}
        {!forOther && showSend && (
          // #10629: on a very small screen the rows scroll under this foot, so
          // it says how many are checked and go with the words
          <SheetSend
            label={single ? t("question.submit") : t("question.submitAll")}
            note={pinnedFoot && multi && checked.count > 0 ? t("question.form.selected", checked) : undefined}
            disabled={!complete}
            onClick={submit}
          />
        )}
      </div>
    </QuestionSheet>
  );
}