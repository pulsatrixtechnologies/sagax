// A user-role line that another bot wrote.
//
// ask_bot, delegate_bot and start_thread all deliver a peer's words into a
// bot's own conversation as a user-role message: that is the turn the model
// answers, and the server stores it that way. The author rides along on
// Message.peerAsk, and the text opens with a bracketed provenance note for
// the model ("[Message from @Chief, another bot in this Sagax
// workspace — …]"). A renderer keyed on role alone shows that line on the
// person's side of the chat, as if they had said it — which is the bug
// this module exists to prevent. The parse is the client twin of
// server/peers/peer-provenance.ts: the field wins; rows stored before it existed
// still open with the note, so the note is read as the fallback.
//
// Shared with the server: a search snippet reads a line the way its bubble
// draws it (server/messages/message-search-query.ts).
import type { WireMessage as Message } from "./wire.ts";
import { isOutsideLine, lineAuthorName } from "./outside-line.ts";

export type PeerDelivery = "ask_bot" | "delegate_bot" | "start_thread" | "coordinate_bots" | "ai_client" | "relayed_reply" | "outside";

export interface PeerLine {
  /** The bot that wrote it; absent on rows older than Message.peerAsk. */
  botId?: string;
  name: string;
  delivery: PeerDelivery;
  /** The words themselves, with the provenance note removed. */
  body: string;
  unattended?: boolean;
}

/** The party an AI client's line names (its chip and its sheet): the
 * renderer shows the localized label for it (`peerName`). */
export const AI_CLIENT_PARTY = "AI client";

// The note is one bracketed line with a fixed opening; the wording after
// the workspace clause varies by delivery and is not needed here.
const PROVENANCE_NOTE =
  /^\[(Message from|Delegated by|Thread opened by) @([^,\]]+), another bot in this Sagax workspace[^\]]*\]\s*/;

const DELIVERY: Record<string, PeerDelivery> = {
  "Message from": "ask_bot",
  "Delegated by": "delegate_bot",
  "Thread opened by": "start_thread",
};

/** Who wrote a line that is neither the person's nor this bot's; null when it is. */
export function peerLine(message: Pick<Message, "role" | "text" | "peerAsk" | "aiClient" | "application" | "sender">): PeerLine | null {
  const text = message.text ?? "";
  if (isOutsideLine(message)) return { name: lineAuthorName(message)!, delivery: "outside", body: text };
  if (message.role !== "user") return null;
  // #9826: an application the person authorized wrote it: named, never as them
  if (message.application && !message.peerAsk) return { name: message.application, delivery: "ai_client", body: text };
  // #291: a person's AI client (send_prompt) wrote it, not the person typing
  if (message.aiClient === true && !message.peerAsk) return { name: AI_CLIENT_PARTY, delivery: "ai_client", body: text };
  const note = PROVENANCE_NOTE.exec(text);
  const name = message.peerAsk?.name ?? note?.[2]?.trim();
  if (!name) return null;
  return {
    botId: message.peerAsk?.botId,
    name,
    delivery: (note && DELIVERY[note[1]]) || "ask_bot",
    body: note ? text.slice(note[0].length) : text,
    ...(message.peerAsk?.unattended ? { unattended: true } : {}),
  };
}

/** What decides how a stored line's bubble draws its words. */
export type DrawnLine = Pick<Message, "role" | "text" | "peerAsk" | "aiClient" | "application">;

/** The words a line's bubble shows, and whether it draws them as Markdown or
 * as typed. A bot's line and a line another party delivered (peerLine) are
 * drawn as Markdown, in a bot's chat (Bubble.tsx) and in the window an
 * exchange folds into, a room's too (BotExchangeChip.tsx). A person's line is
 * drawn as typed, and so is an outside one, which only sits in a room
 * (RoomTextMessage.tsx). src/components/search-line-kinds.dom.test.ts holds
 * those components to this. */
export function drawnWords(line: DrawnLine): { markdown: boolean; body: string } {
  const text = line.text ?? "";
  if (line.role === "bot") return { markdown: true, body: text };
  const peer = isOutsideLine(line) ? null : peerLine(line);
  return peer ? { markdown: true, body: peer.body } : { markdown: false, body: text };
}
