// #7048: whether each member of a room can open a picture, by bot id, computed
// server-side. A member the person does not own reaches her as a public profile,
// which names no engine, yet the room runs it on a model, and that model's
// row decides whether it opens a picture (the shared test,
// shared/picture-read.ts, asked by roomMemberReadsPictures). The server sends
// only the boolean, never the owner's engine id, so the private instance
// identifier stays off the wire. Computed at projection time; an older server
// omits the field and the composer keeps its own verdict for such a member.
export type RoomMemberImageSupport = Record<string, boolean>;
