import { createContext } from "react";

/** The message a button of the app is on, for the sends that say so (`pressedOn`): the server reads what that message
 * is, however old (server/index-leaves/botmailConfined.ts). */
export type PressedOn = { threadId: string; messageId: string };

/** The message a transcript row draws, for a control too deep in it to be handed one (RecordLink.tsx). */
export const RowMessage = createContext<string | undefined>(undefined);

/** `pressedOn` as a send's own field, or nothing when the message is not known. */
export const pressedOn = (threadId: string | undefined, messageId: string | undefined): { pressedOn?: PressedOn } =>
  threadId && messageId ? { pressedOn: { threadId, messageId } } : {};
