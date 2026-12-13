import type { Message } from "@/state/store";
import { startsNewStretch } from "@/lib/bot-exchange";
import { silentChatItem } from "@/lib/goto-lines";
import { peerRelay } from "@/lib/peer-message";
import { teamNoteCount, teamNoteFolded } from "@/lib/team-work";
import { voiceCallVisibleSpan } from "@/lib/voice-call-transcript";
import type { ListedItem } from "./types";

export function listedItemMessages(item: ListedItem): readonly Message[] {
  return item.kind === "message" ? (item.toolRun ? [...item.toolRun.messages, item.message] : [item.message]) : item.kind === "exchange" ? item.run.messages : item.messages;
}

interface RowNeighbours {
  dayAt: number | undefined;
  adjacentRelay: boolean;
  teamNotes: number | undefined;
}

export function transcriptRowNeighbours(items: ListedItem[], windowIds: ReadonlySet<string>, showToolCalls: boolean, botId: string): RowNeighbours[] {
  const hidden = (item: ListedItem) => item.kind === "run" && !showToolCalls && item.messages.every((step) => step.kind === "activity");
  const relayed = (item: ListedItem) => item.kind === "message" && Boolean(peerRelay(item.message, botId));
  const visibleForRelay = (item: ListedItem) => !hidden(item) && !silentChatItem(item, showToolCalls);

  let nextRelay = false;
  const neighbours: RowNeighbours[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    neighbours[i] = { dayAt: undefined, adjacentRelay: nextRelay, teamNotes: undefined };
    if (visibleForRelay(item)) nextRelay = relayed(item);
  }

  let previousAt: number | undefined;
  let previousRelay = false;
  let notes: NonNullable<Message["teamNote"]>[] = [];
  for (const [i, item] of items.entries()) {
    const facts = neighbours[i]!;
    const messages = listedItemMessages(item);
    const { first, last } = item.kind === "voiceCall"
      ? voiceCallVisibleSpan(item.messages, windowIds)
      : { first: messages[0]!, last: messages.at(-1)! };
    if (startsNewStretch(previousAt, first.at)) facts.dayAt = first.at;
    if (!hidden(item)) previousAt = last.at;
    facts.adjacentRelay ||= previousRelay;
    if (visibleForRelay(item)) previousRelay = relayed(item);

    const note = item.kind === "message" ? item.message.teamNote : undefined;
    if (!note) {
      notes = [];
      continue;
    }
    const next = items[i + 1];
    if (!teamNoteFolded(note, next?.kind === "message" ? next.message.teamNote : undefined)) {
      facts.teamNotes = teamNoteCount(note, notes);
    }
    notes.push(note);
  }
  return neighbours;
}
