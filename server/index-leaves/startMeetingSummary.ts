// @ts-nocheck
/** startMeetingSummary (#1388). Pure move from server/index.ts. Also the
 * turn a listening session's stop starts (#4100): same retry while the
 * thread is busy, its own words when it cannot start, and the person who
 * listened as the speaker. */
import { isTurnAdmissionBlocked } from "../turns/turn-dispatch-guard.ts";
export type Host = Record<string, any>;

/** The engine can neither ask before each action nor run without its own tools (turns/unproven-turn.ts). */
const NO_ENGINE = "someone from outside your organization may have spoken, and this bot's engine can't ask you before each action. Choose another engine for this bot.";

export function createStartMeetingSummary(getHost: () => Host): any {
/** `confined`: someone from outside the organization may have spoken (outsideVoice.ts). `transcript`: what was said, for the
 * person when the bot's engine cannot run that turn and nothing else keeps it. */
function startMeetingSummary(botId: string, threadId: string, prompt: string, options: { speaker?: unknown; what?: string; attempt?: number; confined?: unknown; transcript?: string } = {}) {
  const host = getHost();
  const attempt = options.attempt ?? 0;
  const speaker = options.speaker ?? host.turnSpeakers.get(threadId);
  const later = () => { setTimeout(() => startMeetingSummary(botId, threadId, prompt, { ...options, attempt: attempt + 1 }), 30_000).unref(); };
  if (options.confined) {
    // the conversation goes on confined from the moment its turn may start, never while another turn is at work there
    if (host.store.taskByThread(botId, threadId) && attempt < 20 && !host.canAdmitDirectTurn(botId, threadId)) return later();
    host.botmailConfined.setOff({ confined: options.confined }, threadId);
  }
  void host.startTurn(botId, prompt, { threadId, cardContinuation: true, provenance: "unproven", ...(options.confined ? { confined: options.confined } : {}), ...(speaker ? { speaker } : {}) }).catch((error) => {
    if (!host.store.taskByThread(botId, threadId)) return;
    if (isTurnAdmissionBlocked(error) && attempt < 20) return later();
    const refused = options.confined && error?.code === "botmail_engine";
    if (refused && options.transcript) host.store.appendMessage(threadId, { role: "bot", kind: "text", callerData: true, text: `Meeting transcript.\n\n${options.transcript}` });
    const message = refused ? NO_ENGINE : error instanceof Error ? error.message : String(error);
    host.store.appendMessage(threadId, { role: "bot", kind: "activity", tool: host.failedTurnTool(`${options.what ?? "the meeting notes"} could not start: ${message}`) });
  });

}
  return startMeetingSummary;
}
