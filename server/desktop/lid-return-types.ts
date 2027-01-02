import type { RuntimeEvent } from "../../shared/runtime-events.ts";
import type { TurnStart } from "../../shared/custom-rules.ts";
import type { LidAtRest } from "../lid-handoff.ts";
import type { DesktopBridgeOperation } from "./desktop-bridge-operation.ts";

/** What one return did, for the line in the conversation. */
export type LidReturnReport = {
  /** The computer's name, as the person sees it. */
  computer: string;
  /** Files back at their own place. */
  returned: string[];
  /** A name that was taken: the file that was there, and where the returned one is. */
  keptBoth: Array<{ existing: string; returned: string }>;
  /** Files the computer did not take, with its reason: kept on the server. */
  refused: Array<{ path: string; reason: string }>;
  /** Files a rule keeps on the server: it refuses the write, or (`asked`)
   * the person answered no to its card. */
  ruled?: Array<{ path: string; id: string; rule: string; org?: true; own?: true; asked?: true }>;
  /** Files that wait on the server because the person answered no to the card. */
  denied?: number;
  updateRequired?: true;
};

/** A rule that holds a write: Refuse, or Ask first. `words`: the rule as
 * its author wrote it. `org`: the organization's. `own`: the person's rule
 * on the tool itself, not one in words. */
export type LidRule = { id: string; behavior: "deny" | "ask"; words: string; org?: true; own?: true };

/** One write a return is about to make, as a rule reads it. */
export type LidWrite = { startedBy?: TurnStart; person: string; botId: string; threadId: string; path: string; content: string; parts?: () => Iterable<string>; encoding?: "base64" };

/** The conversation side of a return, given by the server (lid-return-host.ts). */
export type LidReturnHost = {
  waitNotice?(input: { person: string; threadId: string; botId: string; limitMs: number; expired: boolean; returning?: boolean }): void;
  publishWait?(event: Extract<RuntimeEvent, { type: "turn.wait_started" | "turn.wait_ended" }>): void;
  turnStartFor?(threadId: string): TurnStart;
  /** Whether this conversation is still there and still this person's to read. */
  threadOpen(input: { person: string; botId: string; threadId: string }): boolean;
  /** One line in the conversation. */
  announce(input: { person: string; botId: string; threadId: string; report: LidReturnReport }): void;
  /** The Refuse or Ask first rule, of the organization or of the person,
   * that covers this write of this bot on this person's computer: read as
   * for a write of an awake computer. Null: none. */
  rule?(input: LidWrite): LidRule | null;
  /** The Ask first card, in the conversation: the person's answer. */
  ask?(input: LidWrite & { paths: string[]; botIds: string[]; computer: string; rule: LidRule }): Promise<"allow" | "deny" | "timeout">;
  /** How the server keeps conversation content at rest: a bundle's files and
   * the return's notes are noted for sealing under the conversation's key,
   * and read back through its reader. Absent: read as they are. */
  atRest?: LidAtRest;
};

export type Context = { botId: string; threadId: string; answers: Map<string, Promise<boolean>> };

export type LidReturnInput = {
  settled?(destination: string, at?: string): void;
  chunked?: boolean;
  selected?: Set<string>;
  wakeId: string;
  updateRequired?: boolean;
  person: string;
  computerId: string;
  /** The computer's name and platform, from its live registration. */
  computer: string;
  platform: string;
  /** The person's setting for this computer, read when it is needed. */
  access: () => "always" | "ask" | "never";
  /** The bridge's request route, on this computer's live registration. */
  send: (operation: DesktopBridgeOperation, context: Context) => Promise<unknown>;
  host?: LidReturnHost;
};
