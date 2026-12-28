import { parseTypedCommand } from "../../shared/harness-commands.ts";
import { skillMentions } from "../../shared/skill-command.ts";
import { parseSaveRunRequest } from "../skills/skill-learn.ts";

// Only turn start has the speaker's engine and skill lists. Keep a leading
// command intact until then, including native skills followed by punctuation.
export function needsCommandTurn(text: string): boolean {
  const line = text.trimStart();
  return line.startsWith("/")
    ? parseTypedCommand(line) !== null || skillMentions(line.split(/\s/, 1)[0]!).length > 0
    : parseSaveRunRequest(line) !== null;
}
