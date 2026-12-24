// The question box: what the bot actually asked, and its own answers.
//
// This is the card for a structured ask — Claude's AskUserQuestion. The
// provider routes it through the permission channel, so without this it
// arrived as "Deny / Always allow / Allow once" over a question like "which
// model should this bot run on?", which is not an answer to anything.
//
// The question itself is the title. Its options are the rows of the shared
// QuestionSheet, each keyed by a letter (A, B, C) that is also its keyboard
// shortcut, with a grey "Something else" row that puts the caret in the
// composer or, outside chat, in the card itself. A set of questions
// gets one tab each and a single send. Once
// answered the card stays, showing what was chosen.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Check } from "lucide-react";
import { api, type Bot, type Message, type OptionCardData } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { whenLabel } from "@/lib/schedule-label";
import { pageTargetKeys } from "@/lib/page-target-copy";
import { canonicalPageTargetId } from "../../shared/page-targets";
import {
  answerWithoutPreamble,
  formatQuestionAnswers,
  isFormCard,
  MAX_CUSTOM_ANSWER,
  QUESTION_TITLE_MAX,
  questionAnswersByQuestion,
  type AskQuestion,
} from "../../shared/ask-question";
import { otherChoiceIndex } from "../../shared/other-choice";
import { answerWithoutNote } from "../../shared/options-card";
import { ROUTINE_PROBLEM_KEY_PREFIX, serverCardKind } from "../../shared/fix-card-keys";
import { ASK_SMALL_PILL, returnFocusToComposer } from "./AskCard";
import { composerForCard, focusDraftEnd } from "@/lib/composer-focus";
import { setQuestionOtherTaker } from "@/lib/question-other-take";
import { forgetClosedQuestionDraft, forgetQuestionDraft, keepQuestionDraft, readQuestionDraft } from "@/lib/question-drafts";
import { TechnicalDetails } from "./ApprovalParts";
import { AskFactsTable } from "./AskFactsTable";
import { CardMarkdown, cardDraftId } from "./CardMarkdown";
import { CardRecordWords } from "./CardRecordText";
import { ExpandableText } from "./ExpandableText";
import { QuestionForm } from "./QuestionForm";
import {
  picksInAnswer,
  QuestionSheet,
  SheetChoices,
  SheetField,
  SheetNote,
  SheetSend,
  sheetIndexForKey,
  sheetKey,
  sheetKeyHandler,
  type SheetChoice,
} from "./QuestionSheet";

/** Localize page-target options when the card carries pageTargetChoice (#2048). */
function localizedPageTargetQuestions(questions: AskQuestion[], card: NonNullable<Message["card"]>): AskQuestion[] {
  const targets = card.pageTargetChoice?.targets;
  if (!targets?.length) return questions;
  const byId = new Map(targets.map((row) => [row.id, row]));
  return questions.map((question) => ({
    ...question,
    question: t("pageTarget.question"),
    // an older card listed two Sagax destinations: the former one is the
    // Sagax page, shown once (D-20261209-036)
    options: question.options.filter((option) => {
      const id = option.id ?? option.label;
      return canonicalPageTargetId(id) === id || !byId.has(canonicalPageTargetId(id));
    }).map((option) => {
      const id = option.id ?? option.label;
      const target = byId.get(id);
      if (!target) return option;
      const keys = pageTargetKeys(id);
      const name = keys ? t(keys.name) : null;
      const description = keys ? t(keys.description) : null;
      return {
        ...option,
        id,
        label: name ?? target.name,
        description: description ?? option.description ?? target.name,
        icon: option.icon ?? target.icon,
      };
    }),
  }));
}

/** What each question has been answered with so far. Option labels and the
 * free-text reply are kept apart so toggling "Other" off cannot silently
 * drop a choice the person already made. */
interface Draft {
  picked: string[];
  custom: string;
  /** the field holds an answer of their own. An empty field is not one. */
  other: boolean;
}

const EMPTY: Draft = { picked: [], custom: "", other: false };
/** A question with nothing to choose from is answered in words only. */
const OPEN: Draft = { picked: [], custom: "", other: true };

/** Where an untouched question's draft starts. */
export function initialDraft(question: AskQuestion): Draft {
  return question.options.length ? EMPTY : OPEN;
}

/** One question, one pick: choosing it is the whole answer, so the card
 * sends it right away rather than waiting for Submit. */
export function answersInOneTap(questions: readonly AskQuestion[]): boolean {
  return questions.length === 1 && !questions[0]!.multiSelect && questions[0]!.options.length > 0;
}

function answersOf(draft: Draft): string[] {
  const custom = draft.other ? draft.custom.trim() : "";
  return custom ? [...draft.picked, custom] : draft.picked;
}

/** The composer's next send, applied to one question of a set. */
function applyOtherAnswer(
  questions: readonly AskQuestion[],
  drafts: Record<number, Draft>,
  index: number,
  text: string,
): { drafts: Record<number, Draft>; send: boolean; next: number } {
  const asked = questions[index];
  if (!asked) return { drafts, send: false, next: -1 };
  const prior = drafts[index] ?? initialDraft(asked);
  const nextDraft: Draft = {
    ...prior,
    custom: text,
    other: true,
    ...(asked.multiSelect ? {} : { picked: [] }),
  };
  const next = { ...drafts, [index]: nextDraft };
  const answeredNow = questions.map((item, itemIndex) => answersOf(next[itemIndex] ?? initialDraft(item)).length > 0);
  if (answeredNow.every(Boolean)) return { drafts: next, send: true, next: -1 };
  const following = questions.findIndex((_, itemIndex) => itemIndex !== index && !answeredNow[itemIndex]);
  return { drafts: next, send: false, next: following };
}

/** The tab label: the model's own header, or a number when it gave none. */
function tabLabel(question: AskQuestion, index: number): string {
  return question.header ?? t("question.tab.numbered", { index: index + 1 });
}

/** The key that picks option `index`: A, B, C… Shown on the row and
 * pressed on the keyboard. Latin in every locale, since it is a key. */
export function choiceKey(index: number): string {
  return sheetKey(index);
}

/** Option index for a pressed key, or -1. Plain letters only: a shortcut
 * never fires while typing in a field or with a modifier held. */
export function choiceIndexForKey(key: string, count: number): number {
  return sheetIndexForKey(key, count);
}

/** The id of the "Other" row, never a label the bot could have written. */
const OTHER_ROW = "\u0000other";

/** Up to this length the question is the card's title. A longer one keeps
 * a short title and opens below it with its own "show full question". */
const TITLE_MAX = QUESTION_TITLE_MAX;

/**
 * The one line an answered card folds into: what was asked, then what was
 * answered. A single question names itself by its header (or its text); a
 * set lists each header beside its answer. The answer text the server kept
 * is read back per question, so the line never shows the model-facing
 * Q:/A: lead-in.
 */
export function settledQuestionLine(
  questions: readonly AskQuestion[],
  answer: string | null | undefined,
): { label: string; value: string } {
  if (!answer) return { label: t("question.status.answered"), value: "" };
  const byQuestion = questionAnswersByQuestion(answer, questions);
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  if (questions.length === 1) {
    const only = questions[0]!;
    const value = byQuestion[only.question] ?? answerWithoutPreamble(answer);
    return { label: only.header ?? only.question, value: flat(value) };
  }
  const parts = questions.flatMap((question, index) => {
    const value = byQuestion[question.question];
    return value ? [`${tabLabel(question, index)}: ${flat(value)}`] : [];
  });
  return {
    label: t("question.status.answered"),
    value: parts.length ? parts.join(" · ") : flat(answerWithoutPreamble(answer)),
  };
}

type QuestionCardProps = {
  /** answered by THREAD, so a question raised inside a room settles the
   * same way as one in a 1:1 chat */
  threadId: string;
  /** who is asking, for the "Name has a question" line; id saves a page-target default */
  bot?: Pick<Bot, "name"> & { id?: string };
  message: Message;
  /** told once the answer was sent, with its words (the Inbox tray shows what follows) */
  onAnswered?: (answer: string) => void;
  /** the answer did not reach the bot: undo what onAnswered showed */
  onAnswerFailed?: () => void;
  /** drawn inside the pinned card over the composer (#3214): no frame of its own */
  embedded?: boolean;
  /** Esc in a form folds the pinned card (#4910) */
  onCollapse?: () => void;
};

/** #10167: the answers being chosen, kept per request so they come back with
 * their card, and forgotten once it takes no answer. */
function useKeptDrafts(threadId: string, card: Message["card"], form: boolean) {
  const draftKey = card?.requestId ? `${threadId}:${card.requestId}` : undefined;
  const [kept] = useState(() => readQuestionDraft<Draft>(draftKey));
  const [drafts, setDrafts] = useState<Record<number, Draft>>(() => (form ? {} : kept?.drafts ?? {}));
  const [active, setActive] = useState(() => (form ? 0 : kept?.at ?? 0));
  useEffect(() => {
    if (!form && Object.keys(drafts).length) keepQuestionDraft(draftKey, { drafts, at: active });
  }, [form, draftKey, drafts, active]);
  // closed while this page was away: the card drawn from history says so
  useEffect(() => {
    forgetClosedQuestionDraft(threadId, card);
  }, [threadId, card]);
  return { draftKey, kept, drafts, setDrafts, active, setActive };
}

/** The card's own field for an answer in words. What will be sent is on screen
 * (#10167): words kept from before a reload or a refused send, or sent from the
 * composer to a set, show in their field with the row marked. Only a field the
 * person opened takes the focus, never one that came back. */
function useOwnField(sheet: RefObject<HTMLDivElement | null>, index: number, question: AskQuestion | undefined, draft: Draft | undefined) {
  const [opened, setOpened] = useState<Record<number, "field" | "composer" | false>>({});
  const openedField = opened[index] === "field";
  const holdsWords = Boolean(question?.options.length && draft?.other && draft.custom.trim());
  useLayoutEffect(() => {
    if (openedField) sheet.current?.querySelector<HTMLTextAreaElement>("[data-question-field]")?.focus();
  }, [sheet, index, openedField]);
  return { opened, setOpened, localField: openedField || holdsWords };
}

function RememberTarget({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="mt-2 flex cursor-pointer items-center gap-2 px-1 text-[12.5px] text-ink-secondary">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} data-page-target-remember="" className="size-3.5 rounded border-ink/20" />
      <span>{t("pageTarget.alwaysUse")}</span>
    </label>
  );
}

// A new request on the same message starts with fresh drafts and focus ownership.
export function QuestionCard(props: QuestionCardProps) {
  return <CardRecordWords copies={props.message.card?.recordTexts}><QuestionBody key={JSON.stringify([props.threadId, props.message.card?.requestId])} {...props} /></CardRecordWords>;
}

function QuestionBody({
  threadId,
  bot,
  message,
  onAnswered,
  onAnswerFailed,
  embedded = false,
  onCollapse,
}: QuestionCardProps) {
  const dispatch = useStoreDispatch();
  const card = message.card;
  // #4219: a room card addressed to one person: the others see it, only
  // that person's answer counts
  const askTo = card?.askTo;
  const viewerId = useStoreSelector((state) => state.config?.viewer?.principalId?.toLowerCase() ?? "");
  // M-20261119-045: a record chip in the bot's words asks in this conversation's composer
  const draftId = useStoreSelector((state) => cardDraftId(state, bot?.id ?? message.from?.botId, threadId));
  const forOther = Boolean(askTo && viewerId && askTo.id.toLowerCase() !== viewerId);
  const questions = useMemo(
    () => localizedPageTargetQuestions(card?.questionRequest?.questions ?? [], card ?? { title: "", subtitle: "", options: [] }),
    [card],
  );
  const form = isFormCard(questions);
  const { draftKey, kept, drafts, setDrafts, active, setActive } = useKeptDrafts(threadId, card, form);
  const [hasComposer, setHasComposer] = useState(false);
  // The server settles the card, but only after a round trip. Holding the
  // sent answer here closes the window where the buttons are still live.
  const [sent, setSent] = useState<string | null>(null);
  // the last answer did not reach the bot: said on the card until the next try
  const [failed, setFailed] = useState(() => kept?.failed === true);
  /** #3471: skipped here, before the server's patch lands */
  const [skippedHere, setSkippedHere] = useState(false);
  /** #2048: remember this publish target as the bot's default. */
  const [rememberTarget, setRememberTarget] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const currentIndex = Math.min(active, questions.length - 1);
  const { opened, setOpened, localField } = useOwnField(sheet, currentIndex, questions[currentIndex], drafts[currentIndex]);
  useLayoutEffect(() => {
    setHasComposer(Boolean(composerForCard(sheet.current)));
  });
  const cancel = useRef<(() => void) | undefined>(undefined);
  const returnFocus = () => {
    cancel.current?.();
    if (!sheet.current) return returnFocusToComposer(); // Forms have their own sheet.
    const input = composerForCard(sheet.current);
    if (input && typeof requestAnimationFrame === "function") requestAnimationFrame(() => input.focus());
  };
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const questionsRef = useRef(questions);
  questionsRef.current = questions;
  const sendRef = useRef<(final: Record<number, Draft>) => void>(() => {});
  const closed = Boolean(card?.answered || card?.skipped || card?.expired || forOther || !questions.length);
  useLayoutEffect(() => () => cancel.current?.(), [closed]);

  const answered = useMemo(
    () => questions.map((question, index) => answersOf(drafts[index] ?? initialDraft(question)).length > 0),
    [questions, drafts],
  );

  if (!card || !questions.length) return null;
  const skipped = Boolean(card.skipped) || skippedHere;
  // expired (#1940), it is closed too: never a live sheet again
  const settled = Boolean(card.answered) || sent !== null || skipped || card.expired === true;
  const single = questions.length === 1;
  const problemTitle = card.askKey?.startsWith(ROUTINE_PROBLEM_KEY_PREFIX) ? card.title?.trim() : undefined;

  // #4490: a form or a checklist: rows with their controls, then the actions
  if (isFormCard(questions)) {
    const answer = skipped ? null : card.answeredText ?? sent;
    const closed = skipped || (!answer && card.expired === true) || (!answer && Boolean(card.answered) && card.answered !== "answer");
    return (
      <QuestionForm
        cardId={message.id}
        title={card.title?.trim() || (bot ? t("question.card.named", { name: bot.name }) : t("question.card.title"))}
        context={card.subtitle}
        draftId={draftId}
        facts={card.facts}
        questions={questions}
        draftKey={draftKey}
        settled={settled}
        answer={answer}
        closed={closed}
        closedNote={skipped ? t("waitingCard.skipped") : card.expired ? t("waitingCard.expired") : undefined}
        answeredBy={closed ? undefined : answererName(card.answeredBy)}
        embedded={embedded}
        failed={failed}
        readOnly={forOther}
        onSend={deliver}
        onDismiss={forOther || embedded || !card.requestId ? undefined : skipCard}
        dismissLabel={t("waitingCard.skipAria")}
        onCollapse={onCollapse}
      />
    );
  }

  if (settled) {
    // #4438: the note a released app reads after the answer is said once, below
    const answer = skipped ? null : card.answeredText !== undefined ? answerWithoutNote(card.answeredText, card.answerNote) : sent;
    // A question nobody answered (the run ended, or it was closed) is not
    // "answered": say so, the rows dimmed.
    const closed = skipped || (!answer && card.expired === true) || (!answer && Boolean(card.answered) && card.answered !== "answer");
    // #3471: skipped or expired, it says so in one quiet line
    // #4438: a card closed because its matter is settled says why
    const closedNote = skipped ? t("waitingCard.skipped") : card.expired ? card.answerNote || t("waitingCard.expired") : undefined;
    return <SettledQuestion draftId={draftId} problemTitle={problemTitle} questions={questions} answer={answer} closed={closed} closedNote={closedNote} answeredBy={closed ? undefined : answererName(card.answeredBy)} answerNote={closed ? undefined : card.answerNote} technical={card.technicalDetails} title={bot ? t("question.card.named", { name: bot.name }) : t("question.card.title")} />;
  }

  const current = questions[currentIndex]!;
  const draft = drafts[currentIndex] ?? initialDraft(current);
  const oneTap = answersInOneTap(questions);
  const answeredCount = answered.filter(Boolean).length;
  const complete = answeredCount === questions.length;
  const multi = Boolean(current.multiSelect);
  const freeText = current.custom !== false;
  const fieldOpen = current.options.length === 0 || localField;

  const update = (index: number, next: Partial<Draft>) =>
    setDrafts((previous) => ({ ...previous, [index]: { ...(previous[index] ?? initialDraft(questions[index]!)), ...next } }));

  const chooseOther = () => {
    const index = currentIndex;
    setFailed(false);
    const input = composerForCard(sheet.current);
    if (!card.requestId) return;
    cancel.current?.();
    // Keep a local draft in its field even if a composer has since appeared.
    if (localField || !input) {
      setOpened((previous) => ({ ...previous, [index]: localField ? false : "field" }));
      if (localField) update(index, { custom: "", other: false });
      else if (!multi) update(index, { picked: [] });
      return;
    }
    if (!questions[index]!.multiSelect) update(index, { picked: [] });
    setOpened((previous) => ({ ...previous, [index]: "composer" }));
    // Ordinary single picks keep the pinned send's retry behavior.
    focusDraftEnd(input);
    if (single && !multi) return;
    // Keep checked choices even when this is the only question.
    cancel.current = setQuestionOtherTaker(input, {
      threadId, requestId: card.requestId,
      apply(typed) {
        const result = applyOtherAnswer(questionsRef.current, draftsRef.current, index, typed);
        draftsRef.current = result.drafts;
        setDrafts(result.drafts);
        if (result.send) sendRef.current(result.drafts);
        else if (result.next >= 0) setActive(result.next);
      },
    });
  };

  const choose = (label: string) => {
    setFailed(false);
    if (label === OTHER_ROW) { chooseOther(); return; }
    if (current.multiSelect) {
      const picked = draft.picked.includes(label)
        ? draft.picked.filter((entry) => entry !== label)
        : [...draft.picked, label];
      update(currentIndex, { picked });
      return;
    }
    // Single-select is a radio group: picking replaces, and picking an
    // option means the free-text answer was not the one they wanted. The
    // armed composer send goes with it: its words would otherwise leave
    // the composer on the next send, eaten instead of sent.
    cancel.current?.();
    update(currentIndex, { picked: [label], other: false, custom: "" });
    setOpened((previous) => ({ ...previous, [currentIndex]: false }));
    if (oneTap) {
      send({ ...drafts, [currentIndex]: { picked: [label], other: false, custom: "" } });
      return;
    }
    // Move to the next question they still owe an answer to, the way the
    // tabs would have been clicked anyway.
    const next = questions.findIndex((_, index) => index !== currentIndex && !answered[index]);
    if (next >= 0) setActive(next);
  };

  // Typing an answer of their own replaces a single pick: the field is the
  // answer now. A multi-select keeps its picks beside the typed one.
  const type = (value: string) => {
    // the field being typed in stays open, emptied or not
    if (current.options.length) setOpened((previous) => ({ ...previous, [currentIndex]: "field" }));
    update(currentIndex, {
      custom: value,
      other: value.trim().length > 0,
      ...(current.multiSelect || !value.trim() ? {} : { picked: [] }),
    });
  };

  const submit = () => {
    if (complete) send(drafts);
  };

  // #4468: an answer in words is this question's answer, so its field sends
  // as soon as it holds text. In a set still owing answers, Enter and the
  // arrow move on to the next one owed, the way a pick does; the last sends.
  const typed = draft.custom.trim().length > 0;
  const fieldSend = () => {
    setFailed(false);
    if (complete) { send(drafts); return; }
    const next = questions.findIndex((_, index) => index !== currentIndex && !answered[index]);
    if (next < 0) return;
    setActive(next);
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(`[data-question-field="${message.id}"]`)?.focus());
  };

  function send(final: Record<number, Draft>) {
    if (settled || !card?.requestId) return;
    const answers = questions.map((question, index) => answersOf(final[index] ?? initialDraft(question)));
    if (answers.some((entry) => !entry.length)) return;
    // #2048: the bot expects the bare target id as the next message.
    const answer = card.pageTargetChoice
      ? (answers[0]?.[0] ?? "").trim()
      : formatQuestionAnswers(questions, answers);
    draftsRef.current = final;
    deliver(answer);
  }
  sendRef.current = send;

  /** The answer text to the bot, the card settled at once (#4490: a form
   * hands its own per-row answer here). */
  function deliver(answer: string) {
    if (settled || !card?.requestId) return;
    if (!answer) return;
    setSent(answer);
    setFailed(false);
    // The composer reads the card, not this component: settle it now so its
    // placeholder goes back to normal without waiting for the server.
    const requestId = card.requestId;
    // #10167: the draft has gone to the bot; a send that does not get there
    // puts it back, for the card that returns (the pinned card drew no card
    // meanwhile, so nothing of the person's is left on screen to keep)
    const sending = form ? readQuestionDraft<unknown>(draftKey) : { drafts: draftsRef.current, at: active };
    forgetQuestionDraft(draftKey);
    dispatch({ type: "cardSettled", threadId, requestId, patch: { answered: "answer", answeredText: answer } });
    returnFocus();
    onAnswered?.(answer);
    const rememberId = rememberTarget && card.pageTargetChoice ? answer : "";
    const respond = () => dispatch({
      type: "decideRequest",
      threadId,
      requestId,
      behavior: "answer",
      message: answer,
      // #4489: the bot's own card resumes its turn: working at the click. A
      // card the server raised itself (a routine fix card) starts no turn.
      ...(serverCardKind(card.askKey) ? {} : { resumes: true }),
      // The answer never reached the bot, so the card must go back to
      // being answerable rather than sitting there looking settled.
      // Settled elsewhere (409): the store already wrote the server's real
      // outcome on the card, so keep it and show no failure.
      onError: (_message, settledElsewhere) => {
        setSent(null);
        if (settledElsewhere) return;
        if (sending) keepQuestionDraft(draftKey, { ...sending, failed: true });
        dispatch({ type: "cardSettled", threadId, requestId, patch: { answered: undefined, answeredText: undefined } });
        setFailed(true); onAnswerFailed?.();
      },
    });
    if (rememberId && bot?.id) {
      void api(`/api/bots/${bot.id}`, {
        method: "PATCH",
        body: JSON.stringify({ pageTargetDefault: rememberId }),
      }).then(respond, respond);
      return;
    }
    respond();
  }

  const factsAt = cardFactsAt(card, message.at);
  const named = bot ? t("question.card.named", { name: bot.name }) : t("question.card.title");
  // The question is the title, the way a person would ask it. A long one,
  // or a set of them, keeps a short title and shows the text below.
  const questionIsTitle = !problemTitle && single && current.question.length <= TITLE_MAX;
  // M-20261119-045: the bot's words are drawn as in its bubble, title included
  const title = problemTitle || (questionIsTitle ? <CardMarkdown text={current.question} draftId={draftId} /> : single && current.header ? current.header : named);
  const meta = !single ? t("question.progress", { answered: answeredCount, count: questions.length }) : undefined;

  // a last option the bot wrote as "Other" / "Autre fuseau" becomes the
  // card's own Other row, so the card never shows two of them (#2804)
  const botOther = freeText ? otherChoiceIndex(current.options.map((option) => option.label)) : -1;
  const otherLabel = t("question.other");
  const otherName = hasComposer && !localField ? t("question.otherToComposer", { label: otherLabel }) : otherLabel;
  const choices: SheetChoice[] = [
    ...current.options.map((option, index) => (index === botOther ? { ...option, id: OTHER_ROW, muted: true, name: otherName } : option)),
    // an options-only question (an ACP engine answers with an option id,
    // never text) has no free-text answer it could send
    ...(freeText && current.options.length && botOther < 0 ? [{ label: otherLabel, id: OTHER_ROW, muted: true, name: otherName }] : []),
  ];
  const picked = (opened[currentIndex] || localField) && current.options.length ? [...draft.picked, OTHER_ROW] : draft.picked;
  // a send of its own only where one tap is not the answer: several picks,
  // several questions; a typed answer sends from its field
  const showSend = !oneTap && (multi || !single);
  // #3471: skipped without an answer, never denied; on the pinned card the
  // control sits on the pinned card's own top row
  const skip = !embedded && card.requestId ? skipCard : undefined;
  // words in the field stay in view too, where one tap would answer otherwise
  const pinnedFoot = embedded && !forOther && (showSend || (freeText && fieldOpen && typed));

  /** #3471: skipped without an answer, never denied. */
  function skipCard() {
    const requestId = card?.requestId;
    if (!requestId) return;
    setSkippedHere(true);
    forgetQuestionDraft(draftKey);
    dispatch({ type: "skipCard", threadId, requestId });
    returnFocus();
  }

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
      {card.questionRequest?.origin === "output" && (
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

      <AskFactsTable facts={card.facts} />

      {!questionIsTitle && (
        <ExpandableText text={current.question} markdown draftId={draftId} className="mb-2 text-[13.5px] leading-relaxed text-ink" />
      )}
      {card.technicalDetails && <TechnicalDetails text={card.technicalDetails} />}
      {multi && <div className="-mt-1 mb-2 text-[12px] text-ink-tertiary">{t("question.multiHint")}</div>}

      {forOther ? (
        <>
          <SheetChoices draftId={draftId} choices={current.options} picked={[]} multi={multi} settled ariaLabel={current.question} onPick={() => {}} />
          <div className="mt-2 px-1 text-[12.5px] leading-snug text-ink-secondary" data-ask-waiting-on="">{t("question.waitingOn", { name: askTo!.name })}</div>
        </>
      ) : (
        <SheetChoices draftId={draftId} choices={choices} picked={picked} multi={multi} ariaLabel={current.question} onPick={choose} />
      )}

      {card.pageTargetChoice && !settled && <RememberTarget checked={rememberTarget} onChange={setRememberTarget} />}

      {/* #10167: what will be sent stays on screen. The pinned card scrolls, so
          the field stays with the failure and the send at its lower edge, as a
          form's actions do; long words scroll in the field. The box is always
          there: a field being typed in is never drawn anew. */}
      <div data-question-foot="" className={cn(pinnedFoot && "sticky bottom-0 z-10 -mb-1 flow-root bg-composer pb-1 [&_textarea]:max-h-[min(10rem,18dvh)]")}>
        {!forOther && freeText && fieldOpen && (
          <SheetField
            value={draft.custom}
            maxLength={MAX_CUSTOM_ANSWER}
            ariaLabel={current.options.length ? t("question.otherPlaceholder") : current.question}
            placeholder={current.options.length ? t("question.otherPlaceholder") : t("question.answerPlaceholder")}
            canSend={typed}
            sendLabel={single ? t("question.submit") : complete ? t("question.submitAll") : t("question.next")}
            onChange={type}
            onSend={fieldSend}
            className={cn(current.options.length > 0 && "mt-2")}
            fieldId={message.id}
          />
        )}
        {failed && (
          <div role="alert" className="mt-2 text-[12.5px] leading-snug text-danger">{t("question.answerFailed")}</div>
        )}
        {!forOther && showSend && (
          <SheetSend label={single ? t("question.submit") : t("question.submitAll")} disabled={!complete} onClick={submit} />
        )}
      </div>
    </QuestionSheet>
  );
}

/** #4219: the name of who answered a keyed room card (its answeredBy
 * names them with their stable id), else nothing. */
function answererName(by: OptionCardData["answeredBy"]): string | undefined {
  return by && by.kind !== "worker" && by.id && by.name ? by.name : undefined;
}

/** The answered card: the same card, each question with what was chosen
 * marked and the rest dimmed, and an answer in words under its rows. */
/** #4438: when a bot's keyed card read its facts (raised, or its words
 * replaced in place), or undefined when it needs no such line: a card the
 * server raised itself is re-checked by the server (shared/fix-card-keys.ts)
 * and an unkeyed one belongs to the turn that is still asking. */
export function cardFactsAt(card: Pick<OptionCardData, "askKey" | "factsAt">, at: number): number | undefined {
  if (!card.askKey || serverCardKind(card.askKey)) return undefined;
  const read = typeof card.factsAt === "number" ? card.factsAt : at;
  return Number.isFinite(read) && read > 0 ? read : undefined;
}

function SettledQuestion({ questions, answer, closed, closedNote, answeredBy, answerNote, technical, title, problemTitle, draftId }: { problemTitle?: string; questions: readonly AskQuestion[]; answer: string | null; closed: boolean; closedNote?: string; answeredBy?: string; answerNote?: string; technical?: string; title: string; draftId?: string }) {
  const byQuestion = answer ? questionAnswersByQuestion(answer, questions) : {};
  const single = questions.length === 1;
  const fallback = answer ? answerWithoutPreamble(answer) : "";
  const parts = questions.map((question) => {
    const value = byQuestion[question.question] ?? (single ? fallback : "");
    // Match by stable id when present (#2048 page targets send the id).
    const keys = question.options.map((option) => option.id ?? option.label);
    return { question, ...picksInAnswer(value, keys) };
  });
  const firstIsTitle = !problemTitle && single && questions[0]!.question.length <= TITLE_MAX;
  return (
    <QuestionSheet ariaLabel={t("question.aria.card")} settled title={problemTitle || (firstIsTitle ? <CardMarkdown text={questions[0]!.question} draftId={draftId} /> : single && questions[0]!.header ? questions[0]!.header : title)}>
      {parts.map(({ question, picked, rest }, index) => (
        <div key={`${index}-${question.question}`} className={cn(index > 0 && "mt-3")}>
          {!firstIsTitle && <ExpandableText text={question.question} markdown draftId={draftId} className="mb-1.5 text-[13.5px] font-medium leading-relaxed text-ink" />}
          <SheetChoices draftId={draftId} choices={question.options} picked={picked} multi={Boolean(question.multiSelect)} settled ariaLabel={question.question} onPick={() => {}} />
          {rest && <SheetNote>{rest}</SheetNote>}
        </div>
      ))}
      {/* an answer the questions cannot be read back from is shown whole */}
      {fallback && parts.every((part) => !part.picked.length && !part.rest) && <SheetNote>{fallback}</SheetNote>}
      {closed && <SheetNote closed>{closedNote ?? t("question.status.closed")}</SheetNote>}
      {/* #4438: what the server did with the answer at once, in one line */}
      {answerNote && <SheetNote>{answerNote}</SheetNote>}
      {technical && <TechnicalDetails text={technical} />}
      {/* #4219: a keyed card of a room says who answered it, in its one note */}
      {answeredBy ? <SheetNote>{t("question.answeredBy", { name: answeredBy })}</SheetNote>
        : !closed && !answer && <SheetNote>{t("question.status.answered")}</SheetNote>}
    </QuestionSheet>
  );
}
