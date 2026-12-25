// The shared-computers routes of the environments handlers (#1383), split
// out of internal-environments-handlers.ts: what the person lends, and one
// operation run on a lent computer, with its safety hold.
import { z } from "zod";
import { copyBetweenComputers, type CopyComputerRequest } from "../computer/copy-between-computers.ts";
import { sharedComputerOperation } from "../computer/shared-computers.ts";
import { reachableMachines } from "../computer/reachable-machines.ts";
import { readPersonalCopy } from "../personal-copy.ts";
import { misuseRefusal } from "../safety/misuse-guardrails.ts";
import { boundToolResult, readOnHint, type BoundToolTextOptions } from "../tools/tool-output-bound.ts";
import type { InternalRouteContext } from "./internal-route.ts";
import { PASS } from "./table.ts";
import { runWithProjectFolder } from "./internal-environments-project-folder.ts";
import { lentComputers, machineList, type InternalEnvironmentsDeps } from "./internal-environments-handlers.ts";

type EnvironmentAnswer = typeof PASS | Promise<void>;

/** The open copy's working line, updated per file. Basename only, same
 * limit as the other file steps. A finished call is left to the turn. */
export function copyProgressPatch(
  messages: readonly { id: string; kind?: string; tool?: { name?: string; ok?: boolean } }[],
  filePath: string,
): { id: string; tool: { name?: string; ok?: boolean; step: { key: "writeFile"; detail: string } } } | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const row = messages[index];
    if (row?.kind !== "activity" || row.tool?.name !== "copy_between_computers" || row.tool.ok !== undefined) continue;
    const base = filePath.split(/[/\\]/).pop() || filePath;
    const detail = [...base].filter(char => { const code = char.charCodeAt(0); return code > 31 && code !== 127; }).join("").slice(0, 40);
    return { id: row.id, tool: { ...row.tool, step: { key: "writeFile", detail } } };
  }
  return null;
}

/** A listing's sizes and dates serve the project folder, not the bot. */
function withoutStats(operation: { action: string }, result: unknown): unknown {
  const answer = result as { isError?: boolean; content?: Array<{ type?: string; text?: string }> } | null;
  if (operation.action !== "list_files" || answer?.isError || typeof answer?.content?.[0]?.text !== "string") return result;
  try {
    const { stats: _stats, ...listed } = JSON.parse(answer.content[0].text) as Record<string, unknown>;
    return { ...answer, content: [{ ...answer.content[0], text: JSON.stringify(listed) }, ...answer.content.slice(1)] };
  } catch { return result; }
}

function boundSharedComputerResult(
  operation: { action: string; encoding?: unknown },
  result: unknown,
  hold?: BoundToolTextOptions["hold"],
): unknown {
  const bound = (hint?: string) => boundToolResult(result, { ...(hint ? { hint } : {}), ...(hold ? { hold } : {}) });
  if (operation.action === "run_command" || operation.action === "list_files" || operation.action === "read_copy") {
    return bound();
  }
  if (operation.action === "read_file" && operation.encoding !== "base64") {
    return bound(readOnHint());
  }
  return result;
}

export function routeSharedComputersGet(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): EnvironmentAnswer {
  const { path, method } = ctx;
  if (!(method === "GET" && path === "/api/internal/shared-computers" && deps.lendingEnabled())) return PASS;
  return handleSharedComputersGet(deps, ctx);
}

async function handleSharedComputersGet(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): Promise<void> {
  const { res, json, capability } = ctx;
  let computers: unknown[];
  try {
    computers = lentComputers(deps, capability);
  } catch (error) {
    const failure = error as { status?: number; message: string; code?: string };
    return json(res, failure.status ?? 409, { error: failure.message, code: failure.code });
  }
  const bot = deps.projectBotForTask(capability.botId, capability.threadId);
  const machines = bot ? (await machineList(deps, capability, bot, computers)).machines : reachableMachines({ loans: computers });
  return json(res, 200, { computers, machines });
}

// Copy one file or folder between two of the person's own computers
// (#8508). Same rules as one operation on a shared computer: the person who
// lent both computers, the folders they lent, the safety hold on the file
// surface. The hash check itself lives in copy-between-computers.ts.
const copyEndpoint = z.object({
  computer_id: z.string().uuid(), folder_id: z.string().uuid(), path: z.string().max(2048),
}).strict();
const copyBody = z.object({ from: copyEndpoint, to: copyEndpoint }).strict();

/** The safety hold on a file path, the same one for a copy between computers
 * and for a project folder that follows a bot. */
function fileHold(deps: InternalEnvironmentsDeps, capability: InternalRouteContext["capability"], principal: string | null, tool: string) {
  const actor = {
    ...deps.misuseActor(principal),
    surface: "file" as const,
    botId: capability.botId,
    threadId: capability.threadId,
    tool,
  };
  const who = deps.safetyPrincipal(capability.threadId);
  return async (text: string) => {
    const misuse = deps.misuseRefusal(text, actor);
    if (misuse) return misuse;
    // full-access: safety-review
    const held = await deps.safetyToolHold({
      text,
      surface: "file",
      tool,
      known: true,
      triage: who.triage || actor.triage,
      threadId: capability.threadId,
      botId: capability.botId,
      review: deps.safetyReviewer(capability.botId),
    });
    return held ? { status: 403, message: held, code: "safety_blocked" as const } : null;
  };
}

/** One operation on the person's computer, whichever kind of server this is. */
function computerRequest(deps: InternalEnvironmentsDeps, capability: InternalRouteContext["capability"], principal: string | null, active: () => boolean): CopyComputerRequest {
  const perspicax = deps.isPerspicax() ? deps.userComputerSpeaking(principal, capability) : null;
  return perspicax
    ? operation => deps.userComputersRequest(perspicax.speaker, operation, active, perspicax.context)
    : operation => deps.sharedComputersRequest(operation, principal, active);
}

export function routeCopyBetweenComputers(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): EnvironmentAnswer {
  const { path, method } = ctx;
  if (!(method === "POST" && path === "/api/internal/copy-between-computers" && deps.lendingEnabled())) return PASS;
  return handleCopyBetweenComputers(deps, ctx);
}

async function handleCopyBetweenComputers(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): Promise<void> {
  const { res, json, capability, readBody } = ctx;
  const parsed = copyBody.safeParse(await readBody());
  if (!parsed.success) return json(res, 400, { error: "Invalid copy request: needs from and to, each a computer_id, folder_id and path." });
  const { from, to } = parsed.data;
  if (from.computer_id === to.computer_id && from.folder_id === to.folder_id && from.path === to.path) {
    return json(res, 400, { error: "The source and the destination are the same file." });
  }
  const principal = deps.sharedComputerPrincipal(capability);
  const active = () => deps.lendingEnabled() && deps.isActive(capability);
  const hold = fileHold(deps, capability, principal, "copy_between_computers");
  const paths = [from.path, to.path].join("\n");
  const misuse = await hold(paths);
  if (misuse) return json(res, misuse.status, { error: misuse.message, code: misuse.code });
  const seen = new Set<string>([paths]);
  const request = computerRequest(deps, capability, principal, active);
  try {
    return json(res, 200, { result: await copyBetweenComputers({
      request, from, to, active,
      onProgress: file => {
        try { deps.reportCopyProgress?.(capability.threadId, file.path); }
        catch { /* the working line only; the copy still finishes */ }
      },
      beforeWrite: async (written, source) => {
        for (const text of [source, written]) {
          if (!text || seen.has(text)) continue;
          seen.add(text);
          const refused = await hold(text);
          if (refused) throw Object.assign(new Error(refused.message), { status: refused.status, code: refused.code });
        }
      },
    }) });
  } catch (error) {
    const e = error as { status?: number; message?: string; code?: string; copied?: unknown; skipped?: unknown; pending?: unknown; empty?: unknown };
    const body: Record<string, unknown> = { error: e.message ?? "The copy failed." };
    if (e.code) body.code = e.code;
    if (Array.isArray(e.copied)) body.copied = e.copied;
    if (Array.isArray(e.skipped)) body.skipped = e.skipped;
    if (Array.isArray(e.pending)) body.pending = e.pending;
    if (Array.isArray(e.empty)) body.empty = e.empty;
    return json(res, e.status ?? 409, body);
  }
}

export function routeSharedComputersPost(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): EnvironmentAnswer {
  const { path, method } = ctx;
  if (!(method === "POST" && path === "/api/internal/shared-computers" && deps.lendingEnabled())) return PASS;
  return handleSharedComputersPost(deps, ctx);
}

async function handleSharedComputersPost(deps: InternalEnvironmentsDeps, ctx: InternalRouteContext): Promise<void> {
  const { res, json, capability, readBody } = ctx;
  const parsed = sharedComputerOperation.safeParse(await readBody());
  if (!deps.lendingEnabled()) return json(res, 404, { error: "unknown internal endpoint" });
  if (!parsed.success || parsed.data.action === "agent_sessions") return json(res, 400, { error: "Invalid shared computer operation" });
  if (["computer_tools", "computer_call"].includes(parsed.data.action) && deps.computerOff(capability.botId)) {
    return json(res, 403, {
      error: "This bot has no computer. Change its Computer setting to use a shared computer's apps and screen.",
    });
  }
  const principal = deps.sharedComputerPrincipal(capability);
  if (parsed.data.action === "read_copy") {
    if (!principal) return json(res, 403, { error: "Only the person who published the copy can read it." });
    const kind = parsed.data.kind;
    const name = parsed.data.name;
    if ((kind !== "chrome" && kind !== "folder") || !name) {
      return json(res, 400, { error: "read_copy needs kind and name." });
    }
    const copy = deps.readPersonalCopy(principal, kind, name)
      ?? readPersonalCopy(deps.dataDir(), principal, kind, name);
    if (!copy) return json(res, 404, { error: "No copy of that name for this person." });
    return json(res, 200, { result: { at: copy.at, kind: copy.kind, name: copy.name, files: copy.files } });
  }
  const active = () => deps.lendingEnabled() && deps.isActive(capability);
  const terminalText = [parsed.data.command, parsed.data.path, parsed.data.content]
    .filter((part) => typeof part === "string")
    .join("\n");
  if (terminalText) {
    const terminalMisuse = deps.misuseRefusal(terminalText, {
      ...deps.misuseActor(principal),
      surface: parsed.data.action === "run_command" ? "terminal" : "file",
      botId: capability.botId,
      threadId: capability.threadId,
      tool: parsed.data.action,
    }) ?? misuseRefusal(terminalText, {
      ...deps.misuseActor(principal),
      surface: parsed.data.action === "run_command" ? "terminal" : "file",
      botId: capability.botId,
      threadId: capability.threadId,
      tool: parsed.data.action,
    });
    if (terminalMisuse) {
      return json(res, terminalMisuse.status, { error: terminalMisuse.message, code: terminalMisuse.code });
    }
  }
  const who = deps.safetyPrincipal(capability.threadId);
  const terminalPrincipal = who.principalId ?? principal ?? undefined;
  const terminalTool = parsed.data.action === "computer_tools"
    ? "computer_list_tools"
    : parsed.data.action === "computer_call"
    ? "computer_use"
    : parsed.data.action;
  // full-access: safety-review
  const terminalHeld = await deps.safetyToolHold({
    text: terminalText || parsed.data.action,
    surface: parsed.data.action === "run_command"
      ? "terminal"
      : parsed.data.action.startsWith("computer")
      ? "computer"
      : "file",
    tool: terminalTool,
    known: true,
    triage: who.triage || deps.misuseActor(principal).triage,
    ...(terminalPrincipal ? { principalId: terminalPrincipal } : {}),
    threadId: capability.threadId,
    botId: capability.botId,
    review: deps.safetyReviewer(capability.botId),
  });
  if (terminalHeld) return json(res, 403, { error: terminalHeld, code: "safety_blocked" });
  const holdCut: BoundToolTextOptions["hold"] = (full) => deps.saveToolResult(capability, full, true);
  const request = computerRequest(deps, capability, principal, active);
  // The bot's own action: on an organization server, as the proven speaker.
  const perspicax = deps.isPerspicax() ? deps.userComputerSpeaking(principal, capability) : null;
  const computerSpeaker = perspicax?.speaker;
  const computerContext = perspicax?.context;
  const own = () => perspicax
    ? deps.userComputersRequest(computerSpeaker, parsed.data, active, computerContext)
    : deps.sharedComputersRequest(parsed.data, principal, active);
  const hold = fileHold(deps, capability, principal, "shared_computer");
  const operation = parsed.data;
  try {
    return json(res, 200, {
      result: await runWithProjectFolder(deps, capability, {
        principal, operation, request, active,
        beforeWrite: async (path) => {
          const refused = await hold(path);
          if (refused) throw Object.assign(new Error(refused.message), { status: refused.status, code: refused.code });
        },
        run: async () => boundSharedComputerResult(operation, withoutStats(operation, await own()), holdCut),
      }),
    });
  } catch (error) {
    const failure = error as { status?: number; message: string };
    if (operation.action !== "project_folder" || !failure.status) throw error;
    return json(res, failure.status, { error: failure.message });
  }
}
