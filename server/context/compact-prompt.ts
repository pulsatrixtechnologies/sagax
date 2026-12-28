// A stable prompt for every engine, and a compact tool list for Claude Code
// on any model (#1276, extended past local models).
//
// A turn was sending the whole agents catalog (about 80,000 to 120,000
// characters, about 20,000 to 30,000 tokens) plus a system prompt whose first
// bytes changed in every conversation (the working folder, the auto memory
// path). A local model re-reads that before its first token. A cloud model
// re-prefills it on every cache miss. Production prefills of about 94,000 to
// 173,000 tokens were already measured on the cloud path.
//
// Stable prefix, every engine, unless the bot or the server says "full":
// the conversation's folder and the sections that differ between two new
// conversations ride at the end of the volatile half. Every rule and every
// section is still sent. Nothing is reworded.
//
// Compact tool list, Claude Code only (local or cloud), same switch:
// - lists the agents tools Claude Code would load up front, or, once the
//   bot's own use is known (server/tools/tool-keep.ts: two sessions of its
//   own evidence), the heart of a chat turn plus the tools it uses and kept;
//   every other agents tool is found with search_tools and run with
//   call_tool (agents-proxy.ts);
// - gates every MCP server the bot owns with the gate's own search
//   (mcp-gate-search.ts): a big catalog lists whole only the tools this bot
//   used and kept, the rest are searched;
// - keeps Claude Code's auto memory in one folder per bot and person.
//   Notes already written in Claude Code's own project folder are copied
//   in once (adoptLegacyAutoMemory). localPrompt full on the bot, or
//   SAGAX_LOCAL_PROMPT=full, leaves that folder unset, so Claude Code
//   reads its own project memory again;
// - turns Claude Code's own tool search off, so what is listed is exactly
//   what Sagax lists, in the same order every time.
// Pi on a local host's model or on the person's own server of this network
// (#6571), and a chat engine on a model server of this machine or network
// (#5927) get the same compact list: the agents core
// listed whole, every other tool one search_tools / call_tool away on its
// own server, read as the tool it runs. Other engines keep the full
// tools/list (or the session's kept listing, server/tools/tool-keep-listing.ts).
// Approvals on Claude Code still read the tool a call_tool runs.
import { createHash } from "node:crypto";
import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { isLocalModelId } from "../drivers/local-inject.ts";
import { isPiLocalModel } from "../models/pi-local-model.ts";

export type LocalPromptMode = "compact" | "full";

/** System prompt sections that ride the volatile half (the first message of
 * a conversation) in a compact turn: the conversation's own folder, the one
 * line of the file locations that differs in every conversation. The rest of
 * the file locations stays in the cached system prompt. */
export const COMPACT_VOLATILE_SECTIONS: ReadonlySet<string> = new Set(["files-cwd"]);

/** Volatile sections that differ between two new conversations of the same
 * bot: in a compact turn they go last in the volatile half, so everything
 * before them (workplace rules, reach, model) is the same bytes in every new
 * conversation and a local model's prefix cache serves it. */
export const COMPACT_VOLATILE_LAST: readonly string[] = ["recent", "stream", "files-cwd"];

/** The volatile half of a compact turn, with the per-conversation sections
 * last (COMPACT_VOLATILE_LAST order). Nothing is dropped or changed. */
export function compactVolatileOrder<T extends { volatile: string; volatileSections: Array<{ id: string; text: string }> }>(prompt: T): T {
  const rank = (id: string) => COMPACT_VOLATILE_LAST.indexOf(id);
  const sections = prompt.volatileSections
    .map((section, index) => ({ section, index }))
    .sort((a, b) => (rank(a.section.id) - rank(b.section.id)) || (a.index - b.index))
    .map(({ section }) => section);
  return { ...prompt, volatileSections: sections, volatile: sections.map((section) => section.text).join("") };
}

/** Stable sections that differ from one bot to the next (its identity, its
 * standing instructions, its folders): on a local model they go last in the
 * stable half, so a bot's first conversation reads every other section from
 * the cache another bot of the server left. */
export const COMPACT_BOT_LAST: readonly string[] = ["persona", "soul", "rules", "finish-until", "setup", "files", "skills", "coordination"];

/** The stable half with the bot's own sections last (COMPACT_BOT_LAST order
 * kept as built). Nothing is dropped or changed. */
export function compactBotLast<T extends { stable: string; sections: Array<{ id: string; text: string }>; volatileSections: Array<{ id: string }> }>(prompt: T): T {
  const volatile = new Set(prompt.volatileSections.map((section) => section.id));
  const stable = prompt.sections.filter((section) => !volatile.has(section.id));
  const own = stable.filter((section) => COMPACT_BOT_LAST.includes(section.id));
  if (!own.length) return prompt;
  const shared = stable.filter((section) => !COMPACT_BOT_LAST.includes(section.id));
  // a moved section keeps a paragraph break before it
  const text = own.map((section) => (/^\s/.test(section.text) ? section.text : `\n\n${section.text}`)).join("");
  return { ...prompt, stable: shared.map((section) => section.text).join("") + text };
}

/** Stable prefix for every engine. Off only when the bot or the server says
 * "full", which also restores the full tool list on Claude Code. */
export function usesStablePrompt(input: { bot?: LocalPromptMode; engine?: LocalPromptMode }): boolean {
  return input.bot !== "full" && input.engine !== "full";
}

type PromptChoice = {
  driverKind: string | undefined;
  model?: string | null;
  /** The engine answers a model server on this machine or network
   * (pi-own-model-servers-access.ts engineOnLocalModel). */
  localModel?: boolean;
  bot?: LocalPromptMode;
  engine?: LocalPromptMode;
};

/** Compact tool list: Claude Code, local or cloud; pi on a local host's
 * model or on a computer's `host::model` row; and (#5927) any engine that
 * answers a model server on this machine or network
 * (`ProviderInstance.localModel`, the "Another server" chat
 * engine; #6571 pi on the person's own server there, engineOnLocalModel):
 * a local model reads the whole request before its first token, so a
 * one-word turn sent every tool's schema and took minutes cold, and a
 * model with a small window could not answer at all. Other engines find
 * tools from the full tools/list, so they stay on that list. */
export function usesCompactPrompt(input: PromptChoice): boolean {
  // #1276: pi too, on a model of a local host, or (#6571) of the person's own
  // server on this network (`localModel`); a cloud model keeps its list.
  // M-20261217-007: the picker gives pi a computer's model as a `host::model`
  // row (preferPiInjectRows, a local host's or the person's own computer's),
  // never as `host/model`: that row is a local model too. Measured on a 35B
  // local model: the whole list was 123 tools, 141 KB, about 42,700 tokens
  // read before the first word.
  if (input.driverKind === "piAgent") return localModelPrompt(input);
  if (input.driverKind === "claudeAgent" || input.localModel === true) return usesStablePrompt(input);
  return false;
}

/** A local answer can come from a computer row on any engine, a native
 * Pi host, or a server the person runs on this network. */
export function isLocalTurnModel(input: Pick<PromptChoice, "driverKind" | "model" | "localModel">): boolean {
  return input.localModel === true || isLocalModelId(input.model) || isPiLocalModel(input.driverKind, input.model);
}

/** #9185: guide references depend on the model and the full-prompt
 * override. An engine can keep its whole tool list and still read guides
 * through sagax_help when the turn has that tool. */
export function localModelPrompt(input: PromptChoice): boolean {
  return usesStablePrompt(input) && isLocalTurnModel(input);
}

/** M-20261217-007: compactBotLast on every compact turn a local model
 * answers, not only pi's. A chat engine on this machine's model server
 * (#5927) and Claude Code on a local model re-read a new bot's identity
 * like pi did (#1276); Claude Code in the cloud keeps the order as built. */
export function compactBotLastWanted(input: { compact: boolean; driverKind: string | undefined; model?: string | null }): boolean {
  return input.compact && (input.driverKind !== "claudeAgent" || isLocalModelId(input.model));
}

/** A stored setting, or undefined. */
export function parseLocalPromptMode(value: unknown): LocalPromptMode | undefined {
  return value === "compact" || value === "full" ? value : undefined;
}

/** Claude Code's auto memory folder for one bot and one person: the same in
 * every conversation they have, never shared with another person. */
export function compactMemoryDir(dataDir: string, botId: string, person: string): string {
  const key = createHash("sha256").update(`${botId}\u0000${person.trim().toLowerCase()}`).digest("hex").slice(0, 32);
  return join(dataDir, "claude-auto-memory", key);
}

/** Claude Code's project key: every character that is not a letter or a
 * digit becomes a hyphen. `/Users/a/b` is `-Users-a-b`. */
export function claudeProjectKey(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}

/** Where Claude Code kept auto memory for one working folder before the
 * compact prompt named a folder of its own. */
export function legacyClaudeAutoMemoryDir(configDir: string, cwd: string): string {
  return join(configDir, "projects", claudeProjectKey(cwd), "memory");
}

/** Copy notes already in Claude Code's project memory into the compact
 * folder. A file the compact folder already has is left as it is. A symlink
 * is not followed. Missing source is a no-op. Returns the names copied. */
export function adoptLegacyAutoMemory(memoryDir: string, legacyDir: string): string[] {
  const from = resolve(legacyDir);
  const to = resolve(memoryDir);
  if (from === to) return [];
  let names: string[];
  try {
    if (!lstatSync(from).isDirectory()) return [];
    names = readdirSync(from);
  } catch {
    return [];
  }
  mkdirSync(to, { recursive: true, mode: 0o700 });
  const copied: string[] = [];
  for (const name of names) {
    if (!name || name === "." || name === ".." || name.includes("/") || name.includes("\\") || name.includes("\0")) continue;
    const source = join(from, name);
    const dest = join(to, name);
    let stat: ReturnType<typeof lstatSync>;
    try { stat = lstatSync(source); } catch { continue; }
    if (!stat.isFile() || stat.isSymbolicLink()) continue;
    try {
      copyFileSync(source, dest, constants.COPYFILE_EXCL);
      copied.push(name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  return copied;
}
