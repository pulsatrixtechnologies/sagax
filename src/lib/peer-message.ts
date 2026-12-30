// Who a line's chip names, and the bot-role lines another bot wrote. The
// user-role ones, and why they exist, are in shared/peer-line.ts.
// The wire shape, so server code and tests can read peer lines too.
import type { WireMessage as Message } from "../../shared/wire.ts";
import { AI_CLIENT_PARTY, type PeerLine } from "../../shared/peer-line.ts";

export { AI_CLIENT_PARTY, peerLine, type PeerDelivery, type PeerLine } from "../../shared/peer-line.ts";

/** Who a line's chip names: an application by its name, an AI client by the
 * app's own word (`aiClient`), a bot by its name. */
export const peerName = (peer: PeerLine, aiClient: string): string =>
  peer.delivery === "ai_client" && peer.name === AI_CLIENT_PARTY ? aiClient : peer.name;

/** A coordinate_bots request another bot sent into this bot's own thread.
 * The server stores it bot-role with the sender on Message.from, so without
 * this it reads as the bot talking to itself. Null for anything else,
 * including a bot's own line. */
export function peerRequest(
  message: Pick<Message, "role" | "text" | "from" | "roomRequest">,
  threadBotId: string,
): PeerLine | null {
  if (message.role !== "bot" || message.roomRequest?.phase !== "request") return null;
  const from = message.from;
  if (!from?.name || from.botId === threadBotId) return null;
  return { botId: from.botId, name: from.name, delivery: "coordinate_bots", body: message.text ?? "" };
}

/** #2808: a teammate's coordinate_bots reply the server relayed into this
 * bot's chat as it is (Message.relayedFrom). The unified chat hides the
 * "<teammate> replied" row, so the bubble itself names who wrote it. */
export function peerRelay(
  message: Pick<Message, "role" | "text" | "relayedFrom">,
  threadBotId: string,
): PeerLine | null {
  const from = message.relayedFrom;
  if (message.role !== "bot" || !from?.name || from.botId === threadBotId) return null;
  return { botId: from.botId, name: from.name, delivery: "relayed_reply", body: message.text ?? "" };
}
