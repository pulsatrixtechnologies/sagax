// Run trouble detection while a routine run works: tool titles, engine
// refusals of native tools, missing final messages and loop-guard stops.
// Moved verbatim out of routines.ts (#9953).
import { ROUTINE_STATUS_MARKER } from "../../shared/routine-result.ts";
import { humanizeToolIds } from "../../shared/tool-display-name.ts";
import type { RoutineRequest } from "./routine-request-waits.ts";

/** One tool however an engine titled the call: without the `mcp__` prefix
 * Claude-style titles carry, and with every run of `_` as one, so a
 * connector name (`cw_psa__query`) and the Grok alias the gate registers
 * for it (`cw_psa_query`, server/mcp/mcp-tool-names.ts) are the same tool. */
export function troubleToolKey(title: string): string {
  return title.replace(/^mcp__/, "").replace(/_{2,}/g, "_");
}

/** Grok's refusal of `use_tool` naming one of its own native tools
 * ("search_tool is a native tool, not an MCP integration tool"): a routing
 * slip the bot recovers from by calling that native tool directly (#2970).
 * Returns the native tool's key (lowercase, words joined by `_`), or
 * undefined when the output is not such a refusal. */
export function nativeToolMisroute(output: string): string | undefined {
  const name = /\b`?(\w+)`? is a native tool\b/i.exec(output)?.[1];
  return name ? nativeToolKey(name) : undefined;
}

/** #3065: the turn that continues a run whose turn ended on Grok refusing
 * use_tool for its own native tools: call them directly this time. */
export function routineNativeToolPrompt(tools: readonly string[]): string {
  const names = tools.join(", ");
  const one = tools.length === 1;
  return `use_tool refused ${names} because ${one ? "it is one of your own native tools" : "they are your own native tools"}, not an MCP integration tool. This turn continues the same routine run: call ${names} directly by ${one ? "its" : "their"} own name, never through use_tool, then finish the routine and report as usual. Do not redo steps that already succeeded.`;
}

/** #4877: the turn that continues a run whose turn ended without its final
 * message (tool steps after its last words, or tools and no words at all).
 * It finishes the run, or ends it saying what failed, why and what to do;
 * a failure that trying again cannot change is said, never retried. */
export function routineFinalMessagePrompt(failedSteps: number): string {
  const said = failedSteps > 0
    ? `This routine run ended without its final message: ${failedSteps} tool ${failedSteps === 1 ? "step" : "steps"} failed after your last words.`
    : "This routine run ended without its final message: your last tool steps ended with nothing said after them.";
  return [
    `[Sagax note, not from the person] ${said} This turn continues the same run, in the same role.`,
    "Read the latest tool results first and do not redo steps that already succeeded. Finish the work the routine needs, then write your final message as the report contract says.",
    `A failure that trying again cannot change (a tool you do not have, a permission the account was refused, a saved result handle that expired) is not retried as is: begin your final message with the line ${ROUTINE_STATUS_MARKER} failed: <what failed, why, what to do> (or partial when the rest was done).`,
    "Never answer a question or an approval for the person, and never pick a choice they did not make.",
  ].join(" ");
}

/** #4877: a run whose turn ended without its final message twice (the
 * second time after being asked for it): what failed, why, what to do. */
export const ROUTINE_FINAL_MESSAGE_LOST = "The run ended without its final message, even after one more turn asked for it, so nothing it did was reported. Open the run's log to see its last steps, then use Run now; if it ends the same way again, the routine's instructions or its tools need a fix.";

/** Tries of the continuation's start while the run's turn is still settling. */
export const NATIVE_TOOL_CONTINUE_TRIES = 10;
export const NATIVE_TOOL_CONTINUE_RETRY_MS = 1_000;

/** A tool title as a native tool key: "Search tool" and "search_tool" match. */
export function nativeToolKey(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

export interface RunTrouble {
  /** Tool item id to its title, for the completion that follows. */
  tools: Map<string, string>;
  /** A tool (by title) whose last calls failed: how often in a row since its
   * last success, and the first line of the latest failure. */
  unresolved: Map<string, { title: string; count: number; output: string; misrouted?: string }>;
  /** An engine error the turn went past. */
  engine?: string;
  /** Flow refused run init / unknown routine: first matching tool output. */
  flowBlocked?: string;
  asks?: RoutineRequest[];
  /** Actions whose approval nobody answered in time: they did not run. */
  unanswered?: string[];
  /** Steps the gate refused beside the reply the bot had already written: they did not run, the reply stands. */
  refused?: string[];
  /** #3009: tool steps that failed in the run, settled later or not. */
  failedSteps?: number;
  /** #3009: tool steps that failed after the bot's last words: those words
   * were a progress line, not the run's final message. */
  failedAfterText?: number;
  /** #4877: tool steps ended after the bot's last words (or with no words
   * at all), failed or not: nothing was said after them. */
  toolsAfterText?: boolean;
  /** Tool steps started and not yet ended, by item id. */
  open?: Set<string>;
  /** Tool steps already running when the bot last spoke: their failure
   * landing after those words does not make them a progress line. */
  openAtText?: Set<string>;
  /** #3009: the loop guard stopped the run (its reason, as recorded). */
  loopStop?: string;
  /** #4839: a tool step completed successfully during this run. */
  stepSucceeded?: boolean;
}

/** #3009: the loop guard's stop reason in words a person reads. */
export function routineLoopStopProblem(reason: string): string {
  const why = humanizeToolIds(reason.replace(/^\s*stuck-loop:\s*/i, "").trim());
  return `The loop guard stopped the run before it finished${why ? `: ${why}` : ""}`;
}
