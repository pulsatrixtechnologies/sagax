// #7048: whether each member of a room can open a picture, by bot id, computed
// server-side. A member the person does not own reaches her as a public profile,
// which names no engine, yet the room runs it on one and that engine decides
// whether it opens a picture (src/lib/failed-send-retry.ts). The server sends
// only the boolean, never the owner's engine id, so the private instance
// identifier stays off the wire. Computed at projection time; an older server
// omits the field and the composer keeps its own verdict for such a member.
export type RoomMemberImageSupport = Record<string, boolean>;
