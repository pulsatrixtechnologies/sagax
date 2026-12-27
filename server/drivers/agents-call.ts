// Carries out one agents tool: checks the arguments, calls the harness, and
// turns the answer into the text the model reads. One core for every front
// end, so a tool validates, refuses and teaches the same way however it was
// reached; the stdio MCP proxy (agents-proxy.ts) is the only front end today.
//
// Nothing here reads the environment or holds state of its own. The caller
// passes a ToolCallContext. Per-turn limits (bots created, threads opened,
// room posts, checking a delegation made this turn) are the harness's: one
// proxy can serve many turns of a warm engine, and only the harness knows
// where a turn begins.
//
// Tool definitions and per-family handlers live under ./agents-tools/.
import { readFileSync } from "node:fs";
import { currentAgentToolName } from "../../shared/agent-tool-renames.ts";
import { missingFieldsError, unknownToolError } from "../../shared/actionable-tool-error.ts";
import { appToolArguments } from "../../shared/record-link-tools.ts";
import { isOpenApiTool } from "../mcp/openapi-tools.ts";
import { WEB_SEARCH_TOOL_NAME } from "../../shared/web-search.ts";
import { ASK_CHOICE_TOOL } from "../../shared/options-card.ts";
import { callCardTool, CARD_TOOL_NAMES } from "./agents-call-cards.ts";
import { callHealthTool, callPhoneTool, PHONE_TOOL_NAME } from "./agents-phone-tools.ts";
import { isHealthTool } from "../../shared/phone-tools.ts";
import { callVideoTool, VIDEO_TOOL_NAME } from "./agents-video.ts";
import { callImageTool, IMAGE_TOOL_NAME } from "./agents-image.ts";
import { callVaultHttpTool, VAULT_HTTP_TOOL_NAME } from "./agents-vault-http-tools.ts";
import { callConnectorSetupTool, CONNECTOR_SETUP_TOOL_NAME } from "./agents-connector-setup.ts";
import { CALL_CONNECTOR_TOOL_NAME, callCallConnectorTool, callConnectorsTool, CONNECTORS_TOOL_NAME } from "./agents-call-connectors.ts";
import { ARTIFACT_TOOL_NAMES, callArtifactTool } from "./agents-call-artifacts.ts";
import { callTaskListTool, TASK_LIST_TOOL_NAMES } from "./agents-call-tasks.ts";
import { HELP_TOOL_NAMES } from "./agents-help-tools.ts";
import { PROGRESS_TOOL_NAMES } from "./agents-progress-tools.ts";
import { WEB_SEARCH_TOOL_NAMES } from "./agents-web-search-tools.ts";
import { RESEARCH_TOOL_NAMES } from "./agents-research-tools.ts";
import { RESEARCH_TOOL_NAME } from "../../shared/research.ts";
import { SETTINGS_TOOL_NAMES } from "./agents-settings-tools.ts";
import { APPROVALS_TOOL_NAMES } from "./agents-approvals-tools.ts";
import { callWaitTool, WAIT_TOOL_NAMES } from "./agents-wait-tools.ts";
import { catalogProfileFromEnv, everyAgentToolName } from "./agents-catalog.ts";
import { WaitsForPerson, clientForTool, harnessClientFromEnv } from "./agents-client.ts";
import type { Json } from "./agents-client.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call-types.ts";
import { remoteSupportFromEnv } from "../remote-support/remote-support-local.ts";
import { callAgentSessionTool } from "./agents-tools/agent-sessions.ts";
import { callCoreTool } from "./agents-tools/core.ts";
import { callRoomsTool } from "./agents-tools/rooms.ts";
import { callTeamTool } from "./agents-tools/team.ts";
import { dropBlankArguments } from "./agents-blank-arguments.ts";
import { callRoutinesTool } from "./agents-tools/routines.ts";
import { callCloudAgentsTool } from "./agents-tools/cloud-agents.ts";
import { callSettingsTool } from "./agents-tools/settings.ts";
import { callTranscriptsTool } from "./agents-tools/transcripts.ts";
import { callComputersTool } from "./agents-tools/computers.ts";
import { callAgentApiTool } from "./agents-tools/agent-api.ts";
import { callPhoneFamilyTool } from "./agents-tools/phone.ts";
import { callChatPostTool } from "./agents-tools/chat-post.ts";
import { callExtrasTool } from "./agents-tools/extras.ts";
import { callPerspicaxTool } from "./agents-tools/perspicax.ts";
import { callGrokBridgeTool } from "./agents-tools/grok-bridge.ts";
import { wrapperAct } from "./agents-tools/shared.ts";

export type { ToolCallContext, ToolCallResult } from "./agents-call-types.ts";
export {
  capResult,
  completedProposalResult,
  sendTeammateRequest,
  wrapperAct,
  githubConnectText,
} from "./agents-tools/shared.ts";

export function toolCallContextFromEnv(env: NodeJS.ProcessEnv): ToolCallContext {
  const profile = catalogProfileFromEnv(env);
  const launchedDepth = Number(env.SAGAX_TURN_DEPTH ?? "0") || 0;
  const depthFile = env.SAGAX_TURN_DEPTH_FILE;
  return {
    botId: profile.botId,
    threadId: env.SAGAX_THREAD_ID ?? "",
    // A process kept across turns reads the current turn's depth each call.
    get depth() {
      if (!depthFile) return launchedDepth;
      try {
        const value = Number(readFileSync(depthFile, "utf8").trim());
        return Number.isInteger(value) && value >= 0 ? value : launchedDepth;
      } catch {
        return launchedDepth;
      }
    },
    externalRuntime: profile.externalRuntime === true,
    coordinating: profile.coordinating === true,
    sharedComputers: profile.sharedComputers,
    client: harnessClientFromEnv(env),
    remoteSupport: remoteSupportFromEnv(env),
  };
}


/** Talk with the person, never an operation: a question put to them on a
 * card they answer, and the end of the call they are on. */
const TALK_TOOLS: ReadonlySet<string> = new Set(["create_options_card", ASK_CHOICE_TOOL, "end_call"]);

export async function callTool(calledName: string, rawArgs: Json, base: ToolCallContext): Promise<ToolCallResult> {
  // a renamed tool's old name runs the new one (shared/agent-tool-renames.ts)
  const name = currentAgentToolName(calledName);
  // Each request of this call names its tool: on a phone call the harness
  // shows the line what is about to run before the route runs
  // (server/voice/call-line-check.ts callLineToolRefusal).
  const context: ToolCallContext = TALK_TOOLS.has(name) ? base
    : Object.create(base, { client: { value: clientForTool(base.client, name), enumerable: true } }) as ToolCallContext;
  // Strict tool-calling engines fill every optional field with "" or null
  // when they mean to leave it out (upstream #5141).
  const given = dropBlankArguments(name, rawArgs);
  // #4507: the one dispatcher of the app's own tools. A record link
  // (`sagax://record/...`) is the chat's own address: a tool whose words
  // leave the app carries its label alone; a file, a skill, an artifact, a
  // memory note or code keeps its words exactly (shared/record-link-tools.ts,
  // the one list, an unlisted tool stripped).
  // M-20261210-001: a card's own prose keeps its links (ask_choice), drawn as chips on the card.
  const args = appToolArguments(name, given);
  const { externalRuntime: EXTERNAL_RUNTIME } = context;
  const { apiResponse } = context.client;

  // Already-extracted leaf handlers (definitions live beside them).
  if (CARD_TOOL_NAMES.has(name)) return callCardTool(name, args, context);
  if (name === PHONE_TOOL_NAME) return callPhoneTool(args, context);
  if (isHealthTool(name)) return callHealthTool(name, args, context);
  if (name === IMAGE_TOOL_NAME) return callImageTool(args, context.client);
  if (name === VIDEO_TOOL_NAME) return callVideoTool(args, context.client);
  if (name === VAULT_HTTP_TOOL_NAME) return callVaultHttpTool(args, context);
  if (name === CONNECTOR_SETUP_TOOL_NAME) return callConnectorSetupTool(args, context);
  if (name === CONNECTORS_TOOL_NAME) return callConnectorsTool(args, context);
  if (name === CALL_CONNECTOR_TOOL_NAME) return callCallConnectorTool(args, context);
  if (ARTIFACT_TOOL_NAMES.has(name)) return callArtifactTool(name, args, context);
  if (TASK_LIST_TOOL_NAMES.has(name)) return callTaskListTool(name, args, context);
  // progress_update (server/progress-registry.ts): the thread's durable
  // progress registry, written on the thread record; no approval.
  if (PROGRESS_TOOL_NAMES.has(name)) {
    if (context.externalRuntime) return { text: `Unknown tool: ${name}`, isError: true };
    const record = args && typeof args === "object" && !Array.isArray(args) ? args : {};
    const { ok, body } = await apiResponse("/api/internal/progress", { method: "POST", body: JSON.stringify(record) });
    if (!ok) return { text: String(body.error ?? "The progress registry could not be changed."), isError: true };
    return { text: String(body.text ?? "") };
  }
  if (HELP_TOOL_NAMES.has(name)) {
    if (typeof args.question !== "string" || !args.question.trim()) {
      return {
        text: missingFieldsError(name, ["question"], {
          hints: { question: "what the person wants to know about Sagax or Perspicax" },
          input: "{ question: string }",
        }),
        isError: true,
      };
    }
    const { ok, body } = await apiResponse("/api/internal/self-knowledge", { method: "POST", body: JSON.stringify({ question: args.question }) });
    if (!ok) return { text: String(body.error ?? "The knowledge base is unavailable; check your own tool list before you answer."), isError: true };
    return { text: String(body.text ?? "") };
  }
  if (WEB_SEARCH_TOOL_NAMES.has(name)) {
    if (EXTERNAL_RUNTIME) return { text: unknownToolError(name, { howToFind: "This runtime cannot search the web." }), isError: true };
    if (typeof args.query !== "string" || !args.query.trim()) {
      return {
        text: missingFieldsError(WEB_SEARCH_TOOL_NAME, ["query"], {
          hints: { query: "what to search for" },
          input: "{ query: string; count?: integer }",
        }),
        isError: true,
      };
    }
    const { ok, body } = await apiResponse("/api/internal/web-search", {
      method: "POST",
      body: JSON.stringify({ query: args.query, ...(typeof args.count === "number" ? { count: args.count } : {}) }),
    });
    if (!ok) return { text: String(body.error ?? "The web search failed."), isError: true };
    return { text: String(body.text ?? "") };
  }
  if (RESEARCH_TOOL_NAMES.has(name)) {
    if (EXTERNAL_RUNTIME) return { text: unknownToolError(name, { howToFind: "This runtime cannot start a research." }), isError: true };
    if (typeof args.question !== "string" || !args.question.trim()) {
      return {
        text: missingFieldsError(RESEARCH_TOOL_NAME, ["question"], {
          hints: { question: "what the report is about, as the person asked it" },
          input: "{ question: string; research_id?: string }",
        }),
        isError: true,
      };
    }
    const { ok, body } = await apiResponse("/api/internal/research", {
      method: "POST",
      body: JSON.stringify({ question: args.question, ...(typeof args.research_id === "string" && args.research_id.trim() ? { research_id: args.research_id } : {}) }),
    });
    if (!ok) return { text: String(body.error ?? "The research could not be started."), isError: true };
    return { text: String(body.text ?? "") };
  }
  if (SETTINGS_TOOL_NAMES.has(name)) {
    if (EXTERNAL_RUNTIME) return { text: unknownToolError(name, { howToFind: "This runtime cannot change settings." }), isError: true };
    const { status, body } = await apiResponse("/api/internal/settings", { method: "POST", body: JSON.stringify(args ?? {}) });
    const text = String(body.text ?? body.error ?? "").slice(0, 12000);
    if (status >= 400 || body.error) return { text: text || "The change was refused.", isError: true };
    return { text: text || "Done." };
  }
  if (APPROVALS_TOOL_NAMES.has(name)) {
    if (EXTERNAL_RUNTIME) return { text: unknownToolError(name, { howToFind: "This runtime cannot answer approvals." }), isError: true };
    const { status, body } = await apiResponse("/api/internal/approvals", { method: "POST", body: JSON.stringify(args ?? {}) });
    const text = String(body.text ?? body.error ?? "").slice(0, 8000);
    if (status >= 400 || body.error) return { text: text || "The answer was refused.", isError: true };
    return { text: text || "Done." };
  }
  if (WAIT_TOOL_NAMES.has(name)) return callWaitTool(name, args, context);

  // Wrapper tools that stand for /api/internal/act (answer_approval, nudge_person,
  // manage_pairing, manage_settings). Perspicax and claims are in their family.
  if (name === "answer_approval" || name === "nudge_person" || name === "manage_pairing" || name === "manage_settings") {
    if (EXTERNAL_RUNTIME) return { text: unknownToolError(name, { howToFind: "This runtime cannot run that action." }), isError: true };
    const act = wrapperAct(name, args);
    if ("error" in act) return { text: String(act.error), isError: true };
    const { status, body } = await apiResponse("/api/internal/act", { method: "POST", body: JSON.stringify(act) });
    const text = String(body.text ?? body.error ?? "").slice(0, 8000);
    if (status >= 400 || body.error) return { text: text || "The action was refused.", isError: true };
    return { text: text || "Done." };
  }

  const familyHandlers = [
    callAgentApiTool,
    callPerspicaxTool,
    callGrokBridgeTool,
    callCoreTool,
    callAgentSessionTool,
    callRoomsTool,
    callTeamTool,
    callRoutinesTool,
    callCloudAgentsTool,
    callSettingsTool,
    callTranscriptsTool,
    callComputersTool,
    callPhoneFamilyTool,
    callChatPostTool,
    callExtrasTool,
  ];
  try {
    for (const handler of familyHandlers) {
      const result = await handler(name, args, context);
      if (result) return result;
    }
  } catch (error) {
    if (error instanceof WaitsForPerson) return { text: error.message };
    throw error;
  }

  if (isOpenApiTool(name)) {
    if (EXTERNAL_RUNTIME) return { text: unknownToolError(name, { howToFind: "This runtime cannot call OpenAPI tools." }), isError: true };
    const { ok, body } = await apiResponse("/api/internal/openapi", {
      method: "POST",
      body: JSON.stringify({ name, arguments: args ?? {} }),
    });
    if (!ok) return { text: String(body.error ?? "The API call failed."), isError: true };
    return { text: String(body.text ?? "") };
  }
  return {
    text: unknownToolError(name, {
      known: everyAgentToolName(),
      howToFind: "Use a tool name from your own list, or search deferred tools first.",
    }),
    isError: true,
  };
}
