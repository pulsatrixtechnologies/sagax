// Per-bot switches for skills the engine loads by itself (Codex ~/.codex/skills
// and ~/.agents/skills, …). Off stays off across restarts; skill folders are
// never deleted.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { isSkillName } from "../../shared/skill-md.ts";

const choicesPath = (botId: string) => join(DATA_DIR, "skill-state", botId, "native-skills.json");
/** `shared` (#9759): skills turned off with a shared skill of the same name, and whether the engine's own was on. */
const choicesSchema = z.object({ off: z.array(z.string()), shared: z.record(z.string(), z.boolean()).optional() });
type Choices = { off: string[]; shared: Record<string, boolean> };

const unreadableWarned = new Set<string>();

/** A file that is there but can't be read counts as nothing switched off. */
function readState(botId: string): Choices {
  const path = choicesPath(botId);
  let why = "not a list of skill names";
  try {
    const parsed = choicesSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (parsed.success) return { off: parsed.data.off.filter(isSkillName).sort(), shared: parsed.data.shared ?? {} };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { off: [], shared: {} };
    why = (error as NodeJS.ErrnoException).code ?? why;
  }
  if (!unreadableWarned.has(path)) {
    unreadableWarned.add(path);
    console.warn(`Native skill switches at ${path} can't be read (${why}); every native skill stays on for that bot until one is switched off again.`);
  }
  return { off: [], shared: {} };
}

const readChoices = (botId: string): string[] => readState(botId).off;

function writeState(botId: string, { off, shared }: Choices): void {
  mkdirSync(dirname(choicesPath(botId)), { recursive: true, mode: 0o700 });
  writeFileAtomic(choicesPath(botId), `${JSON.stringify({ off, ...(Object.keys(shared).length ? { shared } : {}) }, null, 2)}\n`, { mode: 0o600 });
}

/** Names of the native skills this bot has off. */
export function disabledNativeSkillNames(botId: string): string[] {
  return readChoices(botId);
}

export function deniedNativeSkills(botId: string): { names: string[]; origins: string[] } {
  return { names: readChoices(botId), origins: [] };
}

export function isNativeSkillEnabled(botId: string, name: string): boolean {
  return !readChoices(botId).includes(name);
}

/** Persist one bot's native-skill switch. Does not create or delete skill files. */
export function setNativeSkillEnabled(botId: string, name: string, enabled: boolean): { off: string[] } | { error: string } {
  if (!isSkillName(name)) return { error: `invalid skill name "${name}"` };
  const { off: before, shared } = readState(botId);
  const off = before.filter((other) => other !== name);
  if (!enabled) off.push(name);
  else delete shared[name];
  writeState(botId, { off: off.sort(), shared });
  return { off };
}

/** Whether this bot's shared skill of that name was turned off together with the engine's own. */
export function turnedOffWithShared(botId: string, name: string): boolean {
  return Object.hasOwn(readState(botId).shared, name);
}

/** The engine's own skill follows a shared skill of the same name (#9759): off with it, and back to what it was with it. */
export function setNativeSkillWithShared(botId: string, name: string, enabled: boolean): void {
  const { off: before, shared } = readState(botId);
  const wasOn = Object.hasOwn(shared, name) ? shared[name]! : !before.includes(name);
  const off = before.filter((other) => other !== name);
  if (!enabled || !wasOn) off.push(name);
  if (enabled) delete shared[name];
  else shared[name] = wasOn;
  writeState(botId, { off: off.sort(), shared });
}
