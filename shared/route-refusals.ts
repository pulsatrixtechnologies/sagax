// The reasons the runtime refuses a route with (server/index-leaves/roomHandoffProblem.ts):
// a teammate's work, a hand-off into a room, a bot's own turn whose place went away.
// They are the bot's to read, in its tool result or its resume, never the person's
// (M-20261207-060). A failed-turn row whose cause is one of them (servers before that
// fix wrote one when they refused a root, the bot's own turn) is not drawn
// (shared/failure-dedup.ts, and its iOS twin ios/Sources/CompanionCore/FailureDedup.swift).
export const ROUTE_REFUSAL = {
  botGone: "The addressed agent no longer exists",
  roomTaskGone: "Destination room task no longer exists",
  botTaskGone: "Destination bot task no longer exists",
  confidential: "A confidential thread takes no part in teammate work",
  seatGone: "The addressed agent is no longer a member of this room",
  otherPersonRoom: "Destination room includes another person's bot",
  sourceGone: "Source membership or task was removed",
  otherPersonBot: "Room work cannot reach another person's bot",
  sameRoomThread: "Same-room work must stay in the originating conversation",
  notPeer: "The recipient is not an allowed peer of the sender",
  outOfScope: "The recipient is outside the sender's owner's bots",
} as const;

const REFUSALS = new Set<string>(Object.values(ROUTE_REFUSAL));

/** Whether a failed-turn row's cause is only a route refusal of the runtime. */
export function isRouteRefusal(cause: string): boolean {
  return REFUSALS.has(cause.replace(/\s+/g, " ").trim());
}
