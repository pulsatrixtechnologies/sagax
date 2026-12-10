// #7048: which engine each member of a room runs on, by bot id. A member the
// person does not own reaches her as a public profile, which names no engine,
// yet the room runs it on one: this lets her composer judge what that bot can
// open (src/components/Composer.tsx-parts/useComposerSession.ts). Only the id
// of an engine she has, never a setting of the member's. Computed at
// projection time; an older server omits it.
export type RoomMemberEngines = Record<string, string>;