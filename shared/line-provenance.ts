/** Whose words a line at the person's role is (`provenance` in wire.ts), said by what writes it and kept with it
 * (server/messages/written-by.ts): "person", sent by a client of theirs; "handed", written by a bot or by Sagax for a
 * request that was theirs; "unproven", from a text or a call that nothing proves is theirs, or written by a bot on such a
 * request, however far. Absent: a line written before this was kept. */
export type LineProvenance = "person" | "handed" | "unproven";

/** Where work comes from when it is not the person's own words: "unproven", what came in from outside Sagax (what a
 * webhook or an event carries), or what a bot made of it; `unproven:<source>`, a text or a call nothing proves the sender
 * of, whose work asks the person before each action too (shared/confined-by.ts). Kept by whatever such work makes that
 * acts later (server/messages/work-source.ts). */
export type WorkSource = "unproven" | `unproven:${string}`;
/** Whether a value read back from a record, a file or a header is one. */
export const isWorkSource = (value: unknown): value is WorkSource => typeof value === "string" && /^unproven(?::[\w-]{1,200})?$/.test(value);
