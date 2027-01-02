// @ts-nocheck
/** autoRecallPrompt (#1388). Pure move from server/index.ts. */
import { lineAuthor } from "../messages/written-by.ts";
import { cardsFor, fitRecordLines, isViewersOwnRecord, stitchRecall } from "../person-memory/record-lean.ts";
import { noteTurnLean } from "../person-memory/turn-lean.ts";
import { turnIsRecordsOwners } from "../person-memory/turn-records.ts";
import { notesDestination } from "./turnAudience.ts";
import { buildRecall, RECALL_MAX_CHARS } from "../recall/recall.ts";
export type Host = Record<string, any>;

export function createAutoRecallPrompt(getHost: () => Host): any {
function autoRecallPrompt(bot: BotRecord, threadId: string, message: string, asked: { conversations: boolean; userName: string; budget?: RecallBudget; audience?: MemoryDestination; memoryExcerptBytes?: number }) {
  const host = getHost();
  const { autoRecallEnabled, semanticRecallEnabled } = host;

  if (bot.memoryEnabled === false || !autoRecallEnabled(host.cfg)) return "";
  // work handed on from a room recalls what that room may be shown; its
  // prompt then kept the whole notes budget (memoryPromptFor), not an excerpt
  const placed = host.store.groupByThread?.(threadId) && !asked.audience ? undefined : notesDestination(host, bot, threadId);
  const opts = placed ? { ...asked, audience: placed, memoryExcerptBytes: undefined } : asked;
  const roomByThread = new Map<string, GroupRecord>();
  if (opts.conversations) {
    for (const group of host.store.groups) {
      if (!group.memberIds.includes(bot.id) || !host.roomFeedsBot(group, bot)) continue;
      roomByThread.set(group.threadId, group);
      for (const task of group.tasks ?? []) roomByThread.set(task.threadId, group);
    }
  }
  const privateAllow = host.privateRecallFilter(bot, threadId);
  const threadIds = opts.conversations
    ? [...new Set([bot.threadId, ...(bot.tasks ?? []).map((task) => task.threadId), ...roomByThread.keys()])]
      // On a Cloud home a conversation anyone else wrote in never feeds
      // another: its words would reach the owner's turns (and a lent Mac).
      // On an organization server, only this turn's person's own threads.
      .filter((id) => id !== threadId && (!privateAllow || privateAllow(id)))
    : [];
  try {
    const confidential = host.store.isConfidentialThread?.(threadId) === true;
    let recordLines = [];
    let recordSpent = 0;
    let leaned = [];
    if (!confidential) {
      try {
        // the conversation decides whose records open: another person's opens none
        const records = host.personRecordsForBot?.(bot, threadId) ?? null;
        if (records) {
          // a room's thread reads as that room even when the caller named no audience
          const room = opts.audience ? null : host.store.groupByThread(threadId);
          const audience = opts.audience ?? (room ? { kind: "room", id: room.id } : undefined);
          const cards = cardsFor(records, message, {
            ...(audience ? { audience } : {}),
            ...(typeof host.memoryDate === "function" ? { today: host.memoryDate() } : {}),
          });
          const fitted = fitRecordLines(cards, opts.budget?.chars ?? RECALL_MAX_CHARS);
          recordLines = fitted.lines;
          recordSpent = fitted.spent;
          // placed for the bot; the viewer's own record is never a chip
          const ownersTurn = turnIsRecordsOwners(bot.id, threadId);
          leaned = fitted.leanedOn.filter((entry) => !isViewersOwnRecord(records, entry.id, ownersTurn));
        }
      } catch (err) {
        console.warn(`record recall failed for ${bot.id}: ${(err as Error).message}`);
      }
    }
    const budget = recordSpent > 0
      ? { ...opts.budget, chars: Math.max(0, (opts.budget?.chars ?? RECALL_MAX_CHARS) - recordSpent) }
      : opts.budget;
    const recalled = buildRecall({
      botId: bot.id,
      message,
      threadIds,
      label: (id) => {
        const room = roomByThread.get(id);
        if (room) return `room ${JSON.stringify(room.name)}`;
        const task = host.store.taskByThread(bot.id, id);
        if (task) return `chat ${JSON.stringify(task.title)}`;
        return id === bot.threadId ? "your main chat" : "an earlier chat";
      },
      author: (hit) => (hit.role === "user" ? hit.peer ?? lineAuthor({ application: hit.from }, opts.userName) : hit.from ?? bot.name),
      ...(budget ? { budget } : {}),
      ...(opts.audience ? { audience: opts.audience } : {}),
      ...(opts.memoryExcerptBytes ? { memoryExcerptBytes: opts.memoryExcerptBytes } : {}),
      // the local semantic index (server/recall/semantic-index.ts): on unless
      // switched off; FTS5 still fills the block first
      semantic: semanticRecallEnabled(host.cfg)
    });
    const text = stitchRecall(recalled?.text ?? "", recordLines);
    if (leaned.length) noteTurnLean(threadId, leaned);
    if (recalled) console.log(host.autoRecallLogLine(bot.id, recalled.notes, recalled.conversations, threadId));
    // #4407: the recalled conversations' words ride this turn's message, so
    // this conversation's session carries them from now on
    if (recalled?.threadIds.length) host.store.noteCarriedThreads(bot.id, threadId, recalled.threadIds);
    // its memory recalled in this conversation (Total Recall, for whoever wrote that memory)
    if (recalled?.notes) host.recordMastery([{ person: host.achievementThreadPerson(threadId) ?? "", fact: { kind: "memory.recalled", botId: bot.id, threadId } }]);
    return text;
  } catch (err) {
    console.warn(`auto-recall failed for ${bot.id}: ${(err as Error).message}`);
    return "";
  }

}
  return autoRecallPrompt;
}
