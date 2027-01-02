import { CalendarDays, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { keepQuestionDraft, readQuestionDraft } from "@/lib/question-drafts";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { formatQuestionAnswers, LEFT_EMPTY, MAX_CUSTOM_ANSWER, type AskQuestion } from "../../shared/ask-question";
import { EMPTY, optionLabel, rowAnswer, type RowDraft } from "./QuestionForm";
import { QuestionSheet, SheetChoices, SHEET_FIELD, SEND, SEND_MAIN, SEND_OTHER } from "./QuestionSheet";
import { UiMovableBlock, useUiCustomize, useUiZoneProps } from "./ui-customize";

type Props = {
  title: string;
  context?: string;
  questions: readonly AskQuestion[];
  draftKey?: string;
  embedded: boolean;
  failed: boolean;
  readOnly: boolean;
  onSend: (message: string) => void;
  onDecline: () => void;
};

/** Keep the app's wire order independent of the person's layout. Only field
 * positions, never app-provided text or answers, enter synced preferences. */
export function AppQuestionForm({ title, context, questions, draftKey, embedded, failed, readOnly, onSend, onDecline }: Props) {
  const [drafts, setDrafts] = useState(() => readQuestionDraft<RowDraft>(draftKey)?.drafts ?? {});
  const saved = useUiLayout();
  const { active, draft, ensureAppFields } = useUiCustomize();
  const zone = (active ? draft : saved).zones.appForm;
  const zoneProps = useUiZoneProps("appForm");
  const ids = useMemo(() => ["app", "prompt", ...questions.map((_, i) => "field" + (i + 1)), "error", "decline", "send"], [questions]);
  useEffect(() => {
    if (active) ensureAppFields?.(ids);
  }, [active, ensureAppFields, ids]);

  const items: Record<string, ReactNode> = {};
  const labels: Record<string, string> = {};
  items.app = <div className="flex items-center gap-2 font-semibold"><CalendarDays size={16} aria-hidden="true" />{title}</div>;
  labels.app = title;
  if (context) {
    items.prompt = <div className="text-[16px] font-semibold leading-[22px]">{context}</div>;
    labels.prompt = t("approvals.kind.question");
  }
  const answers = questions.map((question, index) => {
    const id = "field" + (index + 1);
    const current = drafts[index] ?? EMPTY;
    const update = (patch: Partial<RowDraft>) => {
      const next = { ...drafts, [index]: { ...current, ...patch } };
      setDrafts(next);
      keepQuestionDraft(draftKey, { drafts: next, at: 0, failed });
    };
    const field = {
      disabled: readOnly, "aria-label": question.question, "aria-required": !question.optional,
      value: current.value, placeholder: question.example ? t("question.app.example", { value: question.example }) : undefined,
    };
    labels[id] = question.question;
    items[id] = (
      <div data-form-row={index} className="space-y-1.5 [&_[data-ask-choice]]:min-h-11">
        <div className="font-medium">{question.question}</div>
        {question.options.length ? (
          <SheetChoices ariaLabel={question.question} disabled={readOnly} picked={current.picked} multi={question.multiSelect}
            choices={question.options.map(option => ({ id: option.id ?? option.label, label: optionLabel(question, option) }))}
            onPick={key => {
              const picked = current.picked;
              update({ picked: picked.includes(key) ? picked.filter(item => item !== key) : question.multiSelect ? [...picked, key] : [key] });
            }} />
        ) : question.kind === "number" ? (
          <input {...field} type="number" step="any" inputMode="decimal" className={cn(SHEET_FIELD, "h-11 w-full")}
            onChange={event => update({ value: event.target.value })} />
        ) : (
          <textarea {...field} rows={question.kind === "long_text" ? 4 : 1} maxLength={MAX_CUSTOM_ANSWER}
            className={cn(SHEET_FIELD, "block min-h-11 w-full resize-none py-[11px] [field-sizing:content]", question.kind === "long_text" && "min-h-24")}
            onChange={event => update({ value: event.target.value })} />
        )}
      </div>
    );
    return zone.hidden.includes(id) ? [] : rowAnswer(question, current);
  });
  if (failed) {
    labels.error = t("computerScreen.state.error");
    items.error = (
      <div role="alert" className="flex items-center gap-2 rounded-[10px] bg-ink/[0.04] p-2.5 text-[14px]">
        <TriangleAlert aria-hidden="true" size={16} className="shrink-0 text-danger" />{t("question.app.failed")}
      </div>
    );
  }
  if (!readOnly) {
    const complete = questions.every((question, index) => question.optional || answers[index]!.length);
    labels.decline = t("pages.decline");
    labels.send = t(failed ? "chat.retry" : "chat.send");
    items.decline = <button type="button" className={cn(SEND, SEND_OTHER, "min-h-11")} onClick={onDecline}>{labels.decline}</button>;
    items.send = (
      <button type="button" data-sheet-send="" className={cn(SEND, SEND_MAIN, "min-h-11")} disabled={!complete}
        onClick={() => onSend(formatQuestionAnswers(questions, answers.map(row => row.length ? row : [LEFT_EMPTY])))}>
        {labels.send}
      </button>
    );
  }
  const list = orderedOf(zone, ids).filter(id => items[id] != null);
  return (
    <QuestionSheet question ariaLabel={title} embedded={embedded}>
      <div {...zoneProps} className="flex flex-wrap justify-end gap-x-1 gap-y-3 break-words text-[14px] leading-5">
        {list.map(id => (
          <UiMovableBlock key={id} zoneId="appForm" id={id} label={labels[id]!} list={list}>
            <div className={cn("min-w-0", id !== "decline" && id !== "send" && "w-full")}>{items[id]}</div>
          </UiMovableBlock>
        ))}
      </div>
    </QuestionSheet>
  );
}
