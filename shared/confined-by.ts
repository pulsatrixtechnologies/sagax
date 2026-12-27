/** What confines work the server hands on: true, a run an email, a phone message or another trigger woke; `unproven:<source>`, a line
 * nothing proves the sender of, whose every action asks the person (server/index-leaves/botmailConfined.ts). */
export type ConfinedBy = true | `unproven:${string}`;

/** What the source of a line nobody can be named for starts with, when it is what a meeting or a conversation listened to
 * left to sum up [D-20261226-008]; the source of no number nor application does (server/messages/written-by.ts). */
export const HEARD_SOURCE = "a9910119";
export const heardSource = (source: string | null | undefined): boolean => typeof source === "string" && source.startsWith(HEARD_SOURCE);
