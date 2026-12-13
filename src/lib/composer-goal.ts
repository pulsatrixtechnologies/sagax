/** What /goal does besides starting one: typed after it (`/goal stop`). */
export const GOAL_SUBCOMMANDS = ["status", "pause", "resume", "stop"] as const;
export type GoalSubcommand = (typeof GOAL_SUBCOMMANDS)[number];

/** The typed `/goal status` (or pause, resume, stop), alone in the draft. */
export function goalSubcommandFromComposer(text: string): GoalSubcommand | null {
  const match = /^\/goal\s+(\w+)\s*$/i.exec(text);
  const word = match?.[1]?.toLowerCase();
  return word && (GOAL_SUBCOMMANDS as readonly string[]).includes(word) ? (word as GoalSubcommand) : null;
}

/** A typed `/goal …` is equivalent to selecting Goal mode from the menu.
 * null means this is an ordinary chat message; an empty string means the
 * command is present but still needs a goal description or attachment. */
export function goalTextFromComposer(text: string): string | null {
  if (goalSubcommandFromComposer(text)) return null;
  const match = /^\/goal(?:\s+([\s\S]*))?$/i.exec(text);
  return match ? (match[1] ?? "").trimStart() : null;
}
