// @ts-nocheck
/** startMeetingSummary (#1388). Pure move from server/index.ts. Also the
 * turn a listening session's stop starts (#4100): same retry while the
 * thread is busy, its own words when it cannot start, and the person who
 * listened as the speaker. */
import { isTurnAdmissionBlocked } from "../turns/turn-dispatch-guard.ts";
export type Host = Record<string, any>;

const SUMMARY_ALONE = "You have no tool here and can do nothing but write. Answer with the summary the text below asks for, and nothing else: do not say you filed, sent or saved anything, and name what is left to do instead.";

/** A short recap in the speakers' own words, with the opening, decisions and closing in order. */
function highlights(transcript: string): string {
  const lines = transcript.split("\n").filter((line) => line.trim());
  const decisions = lines.slice(1, -1).filter((line) => /\b(?:agreed|decided|deadline|next step|follow.up|décidé|échéance|prochaine étape|à faire)\b/iu.test(line));
  const middle = lines.length <= 6 ? lines.slice(1, -1) : decisions.length ? decisions.slice(-4) : lines.slice(-5, -1);
  return [lines[0], ...middle, ...(lines.length > 1 ? [lines.at(-1)] : [])]
    .filter(Boolean).map((line) => line.length > 320 ? line.slice(0, 319) + "…" : line).join("\n");
}

export function createStartMeetingSummary(getHost: () => Host): any {
/** The summary alone, on an engine that can neither ask before each action nor run without its own tools (turns/unproven-turn.ts):
 * one text of the bot's own model, in a session of its own with no tool, which any ask of one ends (drivers/acp/background-text.ts).
 * Null: that engine has no such call, or it did not write. */
async function written(botId: string, prompt: string): Promise<string | null> {
  const host = getHost(), bot = host.store.bot(botId), instance = bot && host.registry.get(bot.modelSelection.instanceId);
  if (!instance?.generateMemoryText || host.policyModelRefusal(instance)) return null;
  try {
    host.assertWithinBudget(host.cfg, host.DATA_DIR);
    const text = await host.bookedOneShot(bot, { instanceId: instance.instanceId, driverKind: instance.driverKind, generateText: instance.generateMemoryText.bind(instance) }, "call-summary")(`${SUMMARY_ALONE}\n\n${prompt}`, { noThinking: true });
    return text.trim() || null;
  } catch (error) {
    console.warn(`[summary] not written with no tool: ${error instanceof Error ? error.name : "error"}`);
    return null;
  }
}

/** `confined`: someone from outside the organization may have spoken (outsideVoice.ts). `transcript`: what was said, for the
 * person when no summary could be written and nothing else keeps it. */
function startMeetingSummary(botId: string, threadId: string, prompt: string, options: { speaker?: unknown; attempt?: number; confined?: unknown; transcript?: string; listeningTranscript?: string } = {}) {
  const host = getHost();
  const attempt = options.attempt ?? 0;
  const speaker = options.speaker ?? host.turnSpeakers.get(threadId);
  const later = () => { setTimeout(() => startMeetingSummary(botId, threadId, prompt, { ...options, attempt: attempt + 1 }), 30_000).unref(); };
  if (options.confined) {
    // the conversation goes on confined from the moment its turn may start, never while another turn is at work there
    if (host.store.taskByThread(botId, threadId) && attempt < 20 && !host.canAdmitDirectTurn(botId, threadId)) return later();
    host.botmailConfined.setOff({ confined: options.confined }, threadId);
  }
  void host.startTurn(botId, prompt, { threadId, cardContinuation: true, provenance: "unproven", ...(options.confined ? { confined: options.confined } : {}), ...(speaker ? { speaker } : {}) }).catch(async (error) => {
    if (!host.store.taskByThread(botId, threadId)) return;
    if (isTurnAdmissionBlocked(error) && attempt < 20) return later();
    const refused = options.confined && error?.code === "botmail_engine";
    const summary = refused ? await written(botId, prompt) : null;
    if (!host.store.taskByThread(botId, threadId)) return;
    if (summary) return void host.store.appendMessage(threadId, { role: "bot", kind: "text", text: summary });
    const words = host.serverApprovalWords(host.languageOfPerson(host.approvalOwnerId(host.store.bot(botId), threadId)));
    const transcript = options.listeningTranscript ?? options.transcript;
    if (refused && transcript) {
      const recap = highlights(transcript);
      if (options.listeningTranscript || recap !== transcript) {
        host.store.appendMessage(threadId, { role: "bot", kind: "text", callerData: true, text: `${words.t("approval.heard.highlights")}\n\n${recap}` });
        if (options.listeningTranscript) return;
      }
    }
    if (refused && options.transcript) host.store.appendMessage(threadId, { role: "bot", kind: "text", callerData: true, text: `${words.t("approval.heard.transcript")}\n\n${options.transcript}` });
    const why = refused ? words.t("approval.heard.noEngine") : words.t("approval.heard.failed", { error: error instanceof Error ? error.message : String(error) });
    host.store.appendMessage(threadId, { role: "bot", kind: "activity", tool: host.failedTurnTool(why) });
  });

}
  return startMeetingSummary;
}
