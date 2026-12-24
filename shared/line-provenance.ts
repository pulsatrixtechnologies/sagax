/** Whose words a line at the person's role is (`provenance` in wire.ts), said by what writes it and kept with it
 * (server/messages/written-by.ts): "person", sent by a client of theirs; "handed", written by a bot or by Sagax for a
 * request that was theirs; "unproven", from a text or a call that nothing proves is theirs, or written by a bot on such a
 * request, however far. Absent: a line written before this was kept. */
export type LineProvenance = "person" | "handed" | "unproven";
