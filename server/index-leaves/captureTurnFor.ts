// @ts-nocheck
/** captureTurnFor (#1388). Pure move from server/index.ts. */
import type { CaptureTurn, RoomLine } from "../memory/memory-capture.ts";
import type { Message } from "../store.ts";
import { extractTurnImages } from "../turns/turn-images.ts";

export type Host = Record<string, any>;

export function createCaptureTurnFor(getHost: () => Host): any {
/** One finished turn: the person's message and the bot's reply on the active path. */
function captureTurnFor(threadId: string, turnId: string) {
  const host = getHost();

  const path = host.store.activePath(threadId);
  const replyAt = path.findLastIndex((message) => message.role === "bot" && message.kind === "text" && message.turnId === turnId);
  if (replyAt < 0) return null;
  const asked = path.slice(0, replyAt).findLast((message) => message.role === "user" && message.kind === "text");
  if (!asked || asked.peerAsk) return null;
  // When the turn was said, from its own row: a capture that runs late keeps a
  // relative day anchored to that day instead of the day it runs.
  const at = path[replyAt]!.at;
  return {
    person: host.extractTurnImages(asked.text ?? "").text,
    bot: path[replyAt]!.text ?? "",
    owner: !asked.sender,
    turnId,
    at
  };

}
  return captureTurnFor;
}

/** How many room lines before a bot's reply capture reads: what it read
 * since it last spoke there, at most this many. */
const ROOM_CAPTURE_LINES = 12;

/** Read the member bot's reply and the room messages since it last spoke.
 * Skip webhooks and require a person's message and a reply on the active path. */
export function captureRoomTurnFor(path: readonly Message[], botId: string, turnId: string): CaptureTurn | null {
  const replyAt = path.findLastIndex((message) => message.role === "bot" && message.kind === "text" && message.turnId === turnId && message.from?.botId === botId);
  if (replyAt < 0) return null;
  const lastSpoke = path.slice(0, replyAt).findLastIndex((message) => message.role === "bot" && message.kind === "text" && message.from?.botId === botId);
  const lines: RoomLine[] = [];
  for (const message of path.slice(lastSpoke + 1, replyAt)) {
    if (message.kind !== "text" || !message.text?.trim()) continue;
    if (message.role === "user") {
      if (message.peerAsk || message.aside) continue;
      const text = extractTurnImages(message.text).text;
      lines.push(message.sender ? { by: "other", name: message.sender.name, text } : { by: "person", name: "Person", text });
    } else if (message.role === "bot" && message.from && message.from.botId !== botId && !message.webhookPost) {
      lines.push({ by: "peer", name: message.from.name, text: message.text });
    }
  }
  const read = lines.slice(-ROOM_CAPTURE_LINES);
  if (!read.some((line) => line.by !== "peer")) return null;
  // When the turn was said, from its own row: a capture that runs late keeps a
  // relative day anchored to that day instead of the day it runs.
  const saidAt = path[replyAt]!.at;
  return {
    person: read.filter((line) => line.by === "person").map((line) => line.text).join("\n"),
    bot: path[replyAt]!.text ?? "",
    // another person's words in the batch keep About me out of it
    owner: !read.some((line) => line.by === "other"),
    turnId,
    at: saidAt,
    room: read,
  };
}
