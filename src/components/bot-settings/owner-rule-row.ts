// The row of an owner's rule as the settings screens read it. Kept in its own file so a
// control that only needs the type does not import the card that renders it (import cycle).
export type RuleBehavior = "allow" | "ask" | "deny";

export interface OwnerRuleRow {
  id: string;
  botId: string | null;
  tool: string;
  scope: Record<string, string>;
  destructive?: "delete" | "bulk" | "external-message";
  behavior: RuleBehavior;
  description: string;
  /** Display only. The exact scope stores a digest, and the description can be renamed. */
  createsRoutine?: boolean;
  legacy?: true;
  /** 2026-10-19: the situation the rule also answers (an admin's card, a
   * held card, a turn that is not the person's own) and the bot's name. */
  from?: "admin" | "hold" | "origin" | "unproven";
  /** The person said it also answers requests that come by email or by text. */
  outside?: true;
  botName?: string;
  /** 2026-10-21: an Always allow someone else saved on an admin's card
   * of this bot (an admin, or its owner holding host.commands): shown to
   * the owner and an admin, removed but never edited here. */
  byOther?: true;
  /** That person's name, never an id. */
  savedBy?: string;
}
