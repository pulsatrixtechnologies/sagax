// #7048: which engine each member of a room runs on, by bot id. A member the
// person does not own reaches her as a public profile, which names no engine,
// yet the room runs it on one: this lets her composer judge what that bot can
// open (src/components/Composer.tsx-parts/useComposerSession.ts). The server
// sends the owner's engine id to every person in the room, not just the owner.
// Computed at projection time; an older server omits it.
export type RoomMemberEngines = Record<string, string>;
export type RoomMemberImageSupport = Record<string, boolean>;
