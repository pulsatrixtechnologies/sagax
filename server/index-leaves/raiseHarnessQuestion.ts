// @ts-nocheck
/** raiseHarnessQuestion (#1388). Pure move from server/index.ts. */
import { ROUTINE_PROBLEM_KEY_PREFIX } from "../../shared/fix-card-keys.ts";
export type Host = Record<string, any>;

export function createRaiseHarnessQuestion(getHost: () => Host): any {
function raiseHarnessQuestion(threadId: string, choice: HarnessChoice, origin: "tool" | "output" = "tool"): { messageId: string } | null {
  const host = getHost();
  const { newId } = host;

  // #4219: a keyed card of a room is raised in the room, by the bot that asks
  const room = host.store.groupByThread(threadId);
  if (!host.store.botByThread(threadId) && !(room && choice.askerBotId && room.memberIds.includes(choice.askerBotId))) return null;
  const requestId = `ask-choice-${newId()}`;
  const header = choice.title !== "Your bot has a question" ? choice.title.slice(0, 40) : undefined;
  const questionOptions = choice.questionOptions?.length
    ? choice.questionOptions
    : choice.options.map((label) => ({ label }));
  // #6376: a publish target card is a real question card, asked the way
  // every other one is: raised here and answered through request.opened,
  // where its rows carry the submit control. The passive row createAgentCard
  // draws beside a raised card ends after its checkbox and stays pending.
  if (choice.pageTargetChoice && !choice.questions?.length) {
    choice = {
      ...choice,
      questions: [{
        ...(header ? { header } : {}),
        question: choice.question,
        options: questionOptions,
        custom: false as const,
      }],
    };
  }
  host.bus.publish({
    eventId: newId(), provider: "harness" as RuntimeEvent["provider"], threadId, createdAt: new Date().toISOString(),
    type: "request.opened", requestType: "question", requestId,
    tool: choice.pageTargetChoice ? "choose_page_target" : "ask_choice",
    summary: choice.question,
    choices: choice.options,
    // #4490: a form's or a checklist's rows, each with its control; the
    // context line is the card's summary
    questions: choice.questions?.length ? choice.questions : [{
      ...(header ? { header } : {}),
      question: choice.question,
      options: questionOptions,
      ...(choice.pageTargetChoice ? { custom: false as const } : {}),
    }],
    ...((choice.questions?.length || choice.card?.askKey?.startsWith(ROUTINE_PROBLEM_KEY_PREFIX)) && choice.title !== "Your bot has a question" ? { askTitle: choice.title } : {}),
    origin, harnessAsk: true,
    // #4238: a card raised quiet shows and waits, without a notification
    ...(choice.quiet ? { quietAsk: true } : {}),
    ...(room && choice.askerBotId ? { askerBotId: choice.askerBotId } : {}),
    // #4205, #4219: the card's key, hold and addressee from its first frame,
    // so its notification reaches the right person
    ...(choice.card ? { askCard: choice.card } : {}),
    ...(choice.pageTargetChoice ? { pageTargetChoice: choice.pageTargetChoice } : {}),
  });
  const messageId = host.askMessageByRequest.get(`${threadId}:${requestId}`);
  return messageId ? { messageId, requestId } : null;

}
  return raiseHarnessQuestion;
}
