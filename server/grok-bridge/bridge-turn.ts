// The turn a linked Grok's message starts in the person's unified chat with a
// bot (#2193). It is the person's own turn (M-20261129-037, lot 5 of the
// device-access plan, #6559): the person speaks through their own linked
// assistant, for example a voice assistant in a car, so the turn has the same
// computers, the same computer choice (select_computer, computer_select) and
// the same device tools as a turn they type in the app, under the same
// per-device rules (Always allow, Ask every time, Never allow:
// D-20261129-009), and its approval cards reach them on their phone and watch.
// It used to start `unattended`, which took select_computer away and read the
// person as someone else for their own approvals. The words stay fenced as
// information, never a GO (bridgeInboundPrompt, fenceBridgePayload).
import type { Message } from "../store.ts";

export type BridgeTurnOptions = {
  threadId: string;
  userMessage: Message;
  speaker: { origin: "person"; principalId: string };
};

/** startTurn's options for a linked Grok's message: the person's own turn. */
export function bridgeTurnOptions(threadId: string, userMessage: Message, personId: string): BridgeTurnOptions {
  return { threadId, userMessage, speaker: { origin: "person", principalId: personId.trim().toLowerCase() } };
}
