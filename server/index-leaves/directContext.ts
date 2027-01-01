// @ts-nocheck
/** directContext (#1388). Pure move from server/index.ts. */
import { webhookPostText } from "../peers/peer-provenance.ts";
import { isOutsideLine, outsideHistory } from "../../shared/outside-line.ts";
import { digestPromptLine } from "../digest.ts";
import { teamNoteContext } from "../team-work/person-note.ts";
import { callRowContext } from "../bots/bot-inbound-telephony.ts";
import { unprovenLineText } from "../messages/written-by.ts";
export type Host = Record<string, any>;

export function createDirectContext(getHost: () => Host): any {
function directContext(bot: BotRecord, threadId: string, messages: Message[]) {
  const host = getHost();
  const { isContextMessage, peerLineText } = host;

  const messagesById = new Map(host.store.messagesFor(threadId).map(message => [message.id, message]));
  // the bot's words of before, when the session of now may not be given them
  // (turnAudience.ts), and what a person's line quotes of them
  const task = host.store.taskByThread?.(bot.id, threadId);
  const earlier = task?.carriedEarlier;
  // what the room's own turn asked for stays with the conversation
  const askedInRoom = Boolean(earlier?.leftOut && task.openedBy?.threadId && host.store.groupByThread(task.openedBy.threadId));
  const sentFromRoom = (id: string) => {
    const parent = host.coordinator?.node(host.coordinator.node(id)?.parentId ?? "");
    return !parent || Boolean(host.store.groupByThread(parent.threadId));
  };
  const leftOut = (m: Message) => Boolean(earlier?.leftOut) && m.at <= earlier.until && (m.role !== "user" || Boolean(m.peerAsk)) && !isOutsideLine(m)
    && !(askedInRoom && m.roomRequest?.phase === "request" && m.from?.botId !== bot.id && sentFromRoom(m.roomRequest.id));
  if (earlier?.leftOut) for (const [id, m] of messagesById) if (leftOut(m)) messagesById.delete(id);
  return messages.filter((m) => isContextMessage(m) && !leftOut(m)).map(m => isOutsideLine(m) ? { id: m.id, ...outsideHistory(m), keep: false } : ({
    id: m.id, role: m.role === "user" ? "user" : "assistant",
    text: m.kind === "compaction" ? ""
      : m.roomRequest?.phase === "result" ? host.teammateReportContext(m.roomRequest.id, bot.id, m, threadId)
        : m.kind === "digest" && m.digest ? digestPromptLine(m.digest, m.from?.name ?? bot.name)
          // #3461: the person's words to a team bot, as a note from the app
          : m.teamNote ? teamNoteContext(m.teamNote)
          // #4236: a call row's caller words, read inside the untrusted markers
          : m.callerData && m.role !== "user" ? callRowContext(m.text ?? "")
          : m.unproven ? unprovenLineText(m.text ?? "", m.application)
          : m.peerAsk ? peerLineText(m.peerAsk.name, m.text ?? "", "delivered")
            : m.webhookPost && m.role !== "user" ? webhookPostText(bot.name, host.transcriptText(m, messagesById, host.cfg.profile?.name?.trim() || "User"))
            : m.role !== "user" && m.from ? host.peerReplayText(m, m.from.name, host.transcriptText(m, messagesById, host.cfg.profile?.name?.trim() || "User"))
              : host.transcriptText(m, messagesById, host.cfg.profile?.name?.trim() || "User"),
    keep: m.roomRequest?.phase === "result" || Boolean(m.peerAsk) || Boolean(m.teamNote) || (m.role !== "user" && (Boolean(m.from) || m.webhookPost === true)),
    ...(m.steered ? { steered: true } : {}),
    ...(m.role === "user" && m.voiceCall ? { spoken: true } : {})
  }));

}
  return directContext;
}
