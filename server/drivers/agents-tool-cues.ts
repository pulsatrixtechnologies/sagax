// A one-line purpose for a tool the bot knows only by name. The full
// description stays on a tool that is loaded whole, so a purpose is said
// once. Tables stay tables. Nothing here points at a second chat.
import { applyCatalogGroups, catalogGroupsOn } from "./agents-catalog-budget.ts";
import { mergeByAction } from "./agents-merged.ts";
import {
  availableTools,
  catalogProfileFromEnv,
  compactListed,
  compactToolsEnv,
  compactToolsFromEnv,
  knownUseFromEnv,
  withCompactNativeDeferral,
  withDeferredRareTools,
  type CatalogProfile,
} from "./agents-catalog.ts";

/** One purpose is one clause. The whole description stays on a loaded tool. */
export const PURPOSE_MAX_CHARS = 180;

const HEADING = "\nWhat a name is for:";

/** The chart, the choice card, the page and the attached file, in that order. */
const PURPOSE: Readonly<Record<string, string>> = {
  show_widget: "a chart in the chat, or a choice card",
  ask_choice: "a choice card",
  propose_page: "a page",
  show_html: "a live page to look at in the chat",
  attach_file: "a file to hand over",
};

const FIRST = ["show_widget", "ask_choice", "propose_page", "show_html", "attach_file"] as const;

const SKIP_NAME = new Set(["start_thread", "coordinate_bots"]);

const REFUSED_CUE = /\b(start_thread|coordinate_bots|second chat|separate thread|separate job|another conversation|never a table|instead of a table|replace a table|call unasked)\b/i;

/** A forced mid-sentence cut must not stop on one of these. A whole sentence may. */
const DANGLING = new Set(["a", "an", "the", "for", "of", "to", "and", "or", "with", "in", "on", "by", "from", "as", "that", "this", "your", "its", "their", "when", "if", "but", "not", "into", "over", "about"]);

export interface CueTool {
  name: string;
  description?: string;
  /** The bot was given the name and not the description. */
  nameOnly?: boolean;
}

function tidy(text: string): string {
  return text.replace(/[\s,;:]+$/u, "").trim();
}

function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

function balanced(text: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** Index of `mark` outside parentheses, or -1. */
function depthZero(text: string, mark: string): number {
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (depth === 0 && char === mark) return index;
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
  }
  return -1;
}

/** Drop parenthetical examples and keep the clause that follows them. */
function asideFree(text: string): string {
  let next = text;
  for (let guard = 0; guard < 4; guard += 1) {
    const open = depthZero(next, "(");
    if (open < 0) break;
    let depth = 0;
    let close = -1;
    for (let index = open; index < next.length; index += 1) {
      const char = next[index];
      if (char === "(") depth += 1;
      else if (char === ")") {
        depth -= 1;
        if (depth === 0) {
          close = index;
          break;
        }
      }
    }
    if (close < 0) break;
    const joined = `${next.slice(0, open)} ${next.slice(close + 1)}`.replace(/\s+/g, " ").replace(/\s+([,;:])/g, "$1").trim();
    if (wordsOf(joined).length < 3) break;
    next = joined;
  }
  return next;
}

/** The longest complete clause that fits. A whole short sentence is kept. */
function shrinkToClause(text: string, max: number): string {
  const plain = asideFree(text);
  if (plain.length <= max && balanced(plain) && wordsOf(plain).length >= 2) return plain;
  let best = "";
  const limit = Math.min(plain.length, max);
  for (let index = 0; index < limit; index += 1) {
    const char = plain[index];
    if (char !== "," && char !== ";" && char !== "(") continue;
    const candidate = tidy(plain.slice(0, index));
    if (candidate.length >= 12 && balanced(candidate) && wordsOf(candidate).length >= 3) best = candidate;
  }
  if (best) return best;
  const kept: string[] = [];
  for (const word of wordsOf(plain)) {
    if ([...kept, word].join(" ").length > max) break;
    kept.push(word);
  }
  while (kept.length > 2) {
    const last = kept[kept.length - 1]!.toLowerCase().replace(/[^a-z']+$/g, "");
    const candidate = tidy(kept.join(" "));
    if (balanced(candidate) && !DANGLING.has(last)) return candidate;
    kept.pop();
  }
  return tidy(kept.join(" "));
}

/** A complete clause from the description, or the name when there is none.
 * Three words used to stop mid-phrase ("Your pages for") and hide the purpose. */
function briefPurpose(description: string | undefined, name: string): string | null {
  const text = (description ?? "").replace(/\s+/g, " ").trim();
  const fallback = name.replaceAll("_", " ");
  if (!text) return REFUSED_CUE.test(fallback) ? null : fallback;
  const sentence = tidy((text.split(/(?<=[.!])\s/)[0] ?? "").replace(/[.!]+$/g, ""));
  if (!sentence) return REFUSED_CUE.test(fallback) ? null : fallback;
  // The sentence itself steers toward a second chat or away from a table.
  if (REFUSED_CUE.test(sentence)) return null;
  const plain = asideFree(sentence);
  const colon = depthZero(plain, ":");
  let clause = plain;
  if (colon > 0) {
    const lead = tidy(plain.slice(0, colon));
    if (wordsOf(lead).length >= 3 && lead.length <= PURPOSE_MAX_CHARS && balanced(lead)) clause = lead;
    else {
      const rest = plain.slice(colon + 1).trim();
      const room = Math.max(24, PURPOSE_MAX_CHARS - lead.length - 2);
      const combined = tidy(`${lead}: ${shrinkToClause(rest, room)}`);
      if (wordsOf(combined).length >= 3 && balanced(combined) && combined.length <= PURPOSE_MAX_CHARS) clause = combined;
    }
  } else clause = shrinkToClause(plain, PURPOSE_MAX_CHARS);
  if (clause.length > PURPOSE_MAX_CHARS) clause = shrinkToClause(clause, PURPOSE_MAX_CHARS);
  if (!clause || !balanced(clause) || REFUSED_CUE.test(clause)) return REFUSED_CUE.test(fallback) ? null : fallback;
  return clause;
}

function purposeFor(tool: CueTool): string | null {
  if (SKIP_NAME.has(tool.name) || REFUSED_CUE.test(tool.name)) return null;
  const named = PURPOSE[tool.name];
  if (named) return REFUSED_CUE.test(named) ? null : named;
  return briefPurpose(tool.description, tool.name);
}

/** One line per name-only tool, priority names first.
 * Every such name is covered. A block cap used to stop early and leave the
 * rest of the listing as a bare name. Each clause stays short instead. */
export function toolCues(tools: readonly CueTool[]): string {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const ordered = [
    ...FIRST.map((name) => byName.get(name)).filter((tool): tool is CueTool => Boolean(tool)),
    ...tools.filter((tool) => !FIRST.includes(tool.name as typeof FIRST[number])),
  ];
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const tool of ordered) {
    if (tool.nameOnly !== true || seen.has(tool.name)) continue;
    seen.add(tool.name);
    const purpose = purposeFor(tool);
    if (!purpose) continue;
    const line = `\n${tool.name}: ${purpose}`;
    if (REFUSED_CUE.test(line)) continue;
    lines.push(line);
  }
  return lines.length ? HEADING + lines.join("") : "";
}

type ListedTool = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
};

function mergeable(tools: readonly ListedTool[]): ListedTool[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    ...(tool.inputSchema ? { inputSchema: tool.inputSchema } : {}),
    ...(tool._meta ? { _meta: tool._meta } : {}),
  }));
}

/** The env the agents server is spawned with. Claude sets the compact list
 * and native deferral when it mounts; other engines set the compact list
 * only. A kept listing already on `env` is left as it is. */
export function agentsListingEnv(input: {
  env: Record<string, string | undefined>;
  driverKind: string;
  compact: { core: "default" | "used"; pinned: readonly string[] } | null;
  knownUse: { pinned: readonly string[] } | null;
  toolSearch: boolean;
}): Record<string, string | undefined> {
  const env = input.env;
  if (input.driverKind === "claudeAgent") {
    if (input.compact) {
      return {
        ...env,
        SAGAX_COMPACT_TOOLS: compactToolsEnv(input.compact),
        ...(input.toolSearch ? { SAGAX_DEFER_RARE_TOOLS: "1" } : {}),
      };
    }
    if (input.toolSearch) {
      return {
        ...env,
        SAGAX_DEFER_RARE_TOOLS: "1",
        SAGAX_MERGED_TOOLS: "1",
        ...(input.knownUse
          ? { SAGAX_DEFER_KNOWN_USE: JSON.stringify({ core: "used", pinned: [...new Set(input.knownUse.pinned)].sort() }) }
          : {}),
      };
    }
    return { ...env, SAGAX_MERGED_TOOLS: "1" };
  }
  if (input.compact) return { ...env, SAGAX_COMPACT_TOOLS: compactToolsEnv(input.compact) };
  return env;
}

/** Tools the turn's listing actually shows, with nameOnly when the description
 * waits for tool search. A pin is loaded whole. A name hidden behind search
 * is not listed here. */
function listedForCues(env: NodeJS.ProcessEnv, profile: CatalogProfile, tools: readonly ListedTool[]): CueTool[] {
  const compact = compactToolsFromEnv(env);
  const bridge = env.SAGAX_CATALOG_BRIDGE === "1" && Boolean(compact);
  const deferRare = env.SAGAX_DEFER_RARE_TOOLS === "1";
  const native = Boolean(compact) && !bridge && deferRare;
  const merge = env.SAGAX_MERGED_TOOLS === "1";
  const groups = catalogGroupsOn(env) && !bridge && !compact;
  let listed: readonly ListedTool[];
  if (bridge && compact) {
    listed = tools.filter((tool) => compactListed(tool.name, { core: "used", pinned: compact.pinned, coordinating: profile.coordinating }));
  } else if (groups) {
    // Behind a group the model does not see the name, so it gets no purpose.
    listed = applyCatalogGroups(tools, env).map((tool) => ({ name: tool.name, description: tool.description }));
  } else if (native && compact) {
    listed = withCompactNativeDeferral(tools, { pinned: compact.pinned, coordinating: profile.coordinating });
  } else if (compact) {
    const whole = tools.filter((tool) => compactListed(tool.name, { ...compact, coordinating: profile.coordinating }));
    listed = merge && compact.core === "kept" ? mergeByAction(mergeable(whole)) : whole;
  } else if (deferRare) {
    const marked = withDeferredRareTools(tools, { coordinating: profile.coordinating, knownUse: knownUseFromEnv(env) });
    listed = merge ? mergeByAction(mergeable(marked)) : marked;
  } else {
    listed = merge ? mergeByAction(mergeable(tools)) : tools;
  }
  return listed.map((tool) => ({
    name: tool.name,
    description: tool.description,
    nameOnly: tool._meta?.["anthropic/alwaysLoad"] === false,
  }));
}

/** Purposes for the tools this turn lists by name only. Empty when every
 * tool is loaded with its description. */
export function toolPurposeLines(env: NodeJS.ProcessEnv): string {
  const profile = catalogProfileFromEnv(env);
  return toolCues(listedForCues(env, profile, availableTools(profile)));
}
