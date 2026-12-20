// HarnessChoice. Pure move from server/index.ts.

export type HarnessChoice = {
  title: string;
  question: string;
  options: string[];
  /** #2048: rich options for the question card (id + description + icon). */
  questionOptions?: import("../../shared/ask-question.ts").AskQuestionOption[];
  pageTargetChoice?: import("../../shared/page-targets.ts").PageTargetChoiceCardData;
  /** #4205, #4219: the keyed card's key, hold and addressee. */
  card?: { askKey?: string; noHold?: true; askTo?: import("../../shared/wire.ts").AskAddressee; facts?: import("../../shared/ask-question.ts").AskFact[] };
  /** #4219: in a room, the member bot that asks. */
  askerBotId?: string;
  /** #4238: raised without ringing (a server card whose own notice rings,
   * or that must not ring at all). */
  quiet?: true;
  /** #4490: a form's or a checklist's rows, each with its control. */
  questions?: import("../../shared/ask-question.ts").AskQuestion[];
};
