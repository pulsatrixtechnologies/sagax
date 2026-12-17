// The stable prompt head of a solo Grok turn on a computer's model
// (M-20261217-009): the bot's one working folder and the name-only session
// profile every conversation of that bot shares. Kept in its own file so
// grok.ts stays within its size pin.

import { dirname, join, resolve } from "node:path";

import { DATA_DIR } from "../../config.ts";
import { narrowsNativeTools } from "../../../shared/tool-scope.ts";
import { GROK_HOST_TOOL_NAMES, GROK_IMAGE_TOOLS, GROK_MCP_TOOLS, GROK_VIDEO_TOOLS } from "../host-tools.ts";
import { isLocalModelId } from "../local-inject.ts";

export interface GrokSoloLocalAgentProfile {
  name: string;
  description: string;
  injectDefaultTools: false;
  tools: string[];
  disallowedTools: string[];
  model?: string;
}

/** ACP `session/new` profile for a solo turn on a computer's model
 * (M-20261217-009): the same bytes in every conversation of the bot, and
 * `send_feedback` never offered. Its description carries the session's path
 * in the middle of the tool list, so it re-read the whole prompt on every
 * new conversation; a name-only profile (like the org one) keeps the head
 * identical, and `--deny` cannot strip the tool on agent stdio. */
export function grokSoloLocalAgentProfile(): GrokSoloLocalAgentProfile {
  return {
    name: "sagax-solo-local",
    description: "Sagax solo turn on a local model. The feedback tool is off.",
    injectDefaultTools: false,
    tools: [...GROK_HOST_TOOL_NAMES.filter((name) => name !== "send_feedback"), ...GROK_MCP_TOOLS, ...GROK_VIDEO_TOOLS, ...GROK_IMAGE_TOOLS],
    disallowedTools: ["send_feedback"],
  };
}

/** The one working folder of a bot's solo conversations on a computer's
 * model (M-20261217-009): `task-workspaces/<bot>`, the parent of every
 * conversation's own folder. The session and its process run there; a
 * conversation's files stay in its subfolder, named by the volatile
 * "Current working folder" line of its first message. `undefined` when the
 * turn's folder is not one of the bot's task-workspace folders (an explicit
 * project folder, already shared and stable). */
export function grokStableWorkspace(botId: string | undefined, cwd: string | undefined): string | undefined {
  if (!botId || typeof cwd !== "string" || !cwd) return undefined;
  const root = join(DATA_DIR, "task-workspaces", botId);
  return dirname(resolve(cwd)) === root ? root : undefined;
}

/** A solo turn on a computer's `host::model` row (M-20261217-009): one
 * stable prompt head per bot. An organization turn already keeps one (its
 * withheld profile); a cloud model keeps today's behavior. */
function grokStableHeadTurn(turn: { withholdHostTools?: boolean; model?: string | null; botId?: string }): boolean {
  return turn.withholdHostTools !== true && turn.botId !== undefined && isLocalModelId(turn.model);
}

/** Turns whose session profile names the model, so set_model is never sent. */
export function grokPinsModelInProfile(turn: { withholdHostTools?: boolean; toolScope?: unknown; model?: string | null; botId?: string }): boolean {
  return turn.withholdHostTools === true || narrowsNativeTools(turn.toolScope) || grokStableHeadTurn(turn);
}

/** M-20261217-009: a solo turn on a computer's model runs in the bot's one
 * folder (task-workspaces/<bot>), never a conversation's own, so the
 * working folder Grok prints in its header stays the same across that
 * bot's conversations; the conversation's files stay in its subfolder,
 * named by the volatile "Current working folder" line of its first
 * message (workspaceCwdPrompt, a compact-prompt volatile section). */
export function grokStableSessionCwd(): (turn: { botId?: string }, cwd: string) => string {
  return (turn, cwd) => grokStableWorkspace(turn.botId, cwd) ?? cwd;
}

/** M-20261217-009: a solo turn on a computer's model gets the same profile
 * in every conversation of the bot (stable head) and never send_feedback,
 * whose description carries the session's path. `null` when the turn is not
 * one; `resolveSlug` is grok.ts's ensureGrokInjectSlug. */
export function grokStableHeadSessionParams(
  turn: { withholdHostTools?: boolean; model?: string | null; botId?: string },
  env: Record<string, string | undefined>,
  resolveSlug: (model: string, env: Record<string, string | undefined>) => string,
): Record<string, unknown> | null {
  if (!grokStableHeadTurn(turn)) return null;
  const profile = grokSoloLocalAgentProfile();
  return { _meta: { agentProfile: turn.model ? { ...profile, model: resolveSlug(turn.model, env) } : profile } };
}