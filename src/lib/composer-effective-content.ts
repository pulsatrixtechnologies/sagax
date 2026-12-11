/** Words the send would carry, or a chip beside them.
 * A bare `/goal` is an empty goal where that command is parsed, so it is not
 * content. A direct message does not parse it, and the words themselves count.
 * The draft store imports this file on its own: the menu module's imports are
 * not valid in the server typecheck. The cases stay aligned with
 * goalTextFromComposer in composer-commands.test.ts. */

const GOAL_SUBCOMMANDS = ["status", "pause", "resume", "stop"] as const;

function bareGoal(text: string): boolean {
  const sub = /^\/goal\s+(\w+)\s*$/i.exec(text);
  const word = sub?.[1]?.toLowerCase();
  if (word && (GOAL_SUBCOMMANDS as readonly string[]).includes(word)) return false;
  const match = /^\/goal(?:\s+([\s\S]*))?$/i.exec(text);
  if (!match) return false;
  return (match[1] ?? "").trim().length === 0;
}

export function composerHasEffectiveContent(text: string, attachmentCount: number, parsesGoal: boolean): boolean {
  if (attachmentCount > 0) return true;
  if (parsesGoal && bareGoal(text)) return false;
  return text.trim().length > 0;
}
