/** ACP session/request_permission and related server→client asks. */
import { argumentsDigest } from "../../approvals/unproven-rule.ts";
import { MAX_QUESTION_TEXT, parseAskQuestions, parseChoices, questionAnswersByQuestion } from "../../../shared/ask-question.ts";
import { parseToolId } from "../../../shared/approval-describe.ts";
import type { RequestOutcome } from "../../contracts.ts";
import { newId } from "../../contracts.ts";
import { tellCallArguments } from "../../harness/call-arguments.ts";
import { searchedCallToolServer, searchedServerCall } from "../../../shared/searched-tool-call.ts";
import { keptSearchedServers } from "../../mcp/mcp-gate-search.ts";
import { acpPermissionCommand } from "../permission-command.ts";
import { acpHostToolRequest } from "../host-tools.ts";
import { acpReadPaths } from "../../own-file-reads.ts";
import { askInputDetail } from "../../tools/tool-summary.ts";
import { connectorAsk } from "./connector-ask.ts";
import { gatedMcpAsk } from "./gated-mcp-ask.ts";
import { sessionOperationKey } from "./helpers.ts";
import { openQuestionRequest, questionRequestFor } from "./question-requests.ts";
import type { AcpSession, AcpSupport, AcpTurn } from "./types.ts";
import { reportBackgroundError } from "../../background-error.ts";


/** Every argument the agent told of a call, with the files it says the call touches. Undefined: none told. */
export function acpCallArguments(toolCall: { rawInput?: unknown; locations?: unknown; content?: unknown }, searched?: unknown): unknown {
  if (searched !== undefined) return searched;
  const files = [...(Array.isArray(toolCall.locations) ? toolCall.locations : []), ...(Array.isArray(toolCall.content) ? toolCall.content.filter((part) => part?.type === "diff") : [])]
    .map((one) => one?.path).filter((path) => typeof path === "string");
  const { rawInput } = toolCall;
  if (rawInput === undefined || rawInput === null) return files.length ? { paths: files } : undefined;
  return { ...(typeof rawInput === "object" && !Array.isArray(rawInput) ? rawInput : { command: rawInput }), ...(files.length ? { touchedPaths: files } : {}) };
}

/** A permission's wait: the turn's own (a routine run's), else 15 minutes. */
export function approvalWaitMs(turnWait: number | undefined): number {
  return typeof turnWait === "number" && Number.isFinite(turnWait) && turnWait >= 1_000 ? turnWait : 15 * 60_000;
}
export type PermissionHandlerDeps = {
  support: AcpSupport;
  DRIVER_KIND: string;
  DENY_TIMEOUT_NOTE: string;
  QUESTION_NO_MATCH_NOTE: string;
  threadId: string;
  commandCwd: string | undefined;
  send: (obj: unknown) => void;
  emit: (event: any) => void;
  base: (threadId: string, turnId: string) => Record<string, unknown>;
  sessionAllows: Map<string, Set<string>>;
  handleClientFileRequest: (msg: any) => Promise<void>;
  getSession: () => AcpSession;
  active: Map<string, { interrupt: () => void }>;
};

export function createPermissionHandler(deps: PermissionHandlerDeps) {
  const {
    support, DRIVER_KIND, DENY_TIMEOUT_NOTE, QUESTION_NO_MATCH_NOTE,
    threadId, commandCwd, send, emit, base, sessionAllows, handleClientFileRequest,
    getSession, active,
  } = deps;

        return (msg: any, current: AcpTurn) => {
          current.state.startupActivity = true;
          if (current.state.promptSent) current.acknowledge();
          if (msg.method === "fs/read_text_file" || msg.method === "fs/write_text_file") {
            void handleClientFileRequest(msg).catch(reportBackgroundError);
            return;
          }
          const questionRequest = questionRequestFor(support.questionRequests, msg.method);
          if (questionRequest) {
            return openQuestionRequest(msg, questionRequest, current, send, emit, () => base(threadId, current.turnId));
          }
          if (msg.method !== "session/request_permission") {
            // never leave an unknown server request hanging — the agent blocks
            return send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } });
          }
          const params = msg.params ?? {};
          current.flushAssistantText();
          const options: Array<{ optionId?: string; kind?: string; name?: string }> = Array.isArray(params.options) ? params.options : [];
          const optionFor = (want: "allow" | "reject") =>
            options.find((o) => o.kind === `${want}_once` && typeof o.optionId === "string")?.optionId
              ?? options.find((o) => String(o.kind ?? "").startsWith(want) && typeof o.optionId === "string")?.optionId
              ?? null;
          const optionAlways = options.find((o) => o.kind === "allow_always" && typeof o.optionId === "string")?.optionId ?? null;
          const cancelled = { outcome: { outcome: "cancelled" } };
          const missing = (want: string) =>
            emit({
              ...base(threadId, current.turnId),
              type: "runtime.error",
              message: `${DRIVER_KIND} offered no "${want}" permission option — cancelling the request instead of guessing`,
            });

          // #1931: an ask may carry only the call's id, its arguments having
          // come with the earlier tool_call: the card reads those
          const asked = params.toolCall ?? {};
          const streamed = typeof asked.toolCallId === "string" ? current.toolInputs?.get(asked.toolCallId) : undefined;
          const toolCall = asked.rawInput === undefined && streamed !== undefined ? { ...asked, rawInput: streamed } : asked;
          const isQuestion = String(toolCall.toolCallId ?? "").startsWith("interaction_");
          // Organization server: the engine's own tools are withheld by its
          // profile (server/drivers/host-tools.ts). Should one still ask to
          // run a command or change a file here, it is declined before any
          // card or Full-access auto-accept, as for Codex.
          if (current.turn.withholdHostTools === true && !isQuestion && acpHostToolRequest(toolCall)) {
            const reject = optionFor("reject");
            return send({
              jsonrpc: "2.0",
              id: msg.id,
              result: reject ? { outcome: { outcome: "selected", optionId: reject } } : cancelled,
            });
          }
          if (current.turnConfig.fullAuto && current.turn.approvalMode === undefined && !isQuestion) {
            const allow = optionFor("allow");
            if (!allow) missing("allow");
            return send({
              jsonrpc: "2.0",
              id: msg.id,
              result: allow ? { outcome: { outcome: "selected", optionId: allow } } : cancelled,
            });
          }
          // Sagax approval gate: the agent asks about an MCP call that the gate
          // itself holds unless it is a reviewed read. Allow once (never
          // always), so the gate's decision is the only one, on the person's
          // own computer too: one card per call, never two.
          if (!isQuestion && gatedMcpAsk(toolCall, current.gatedServers)) {
            const allow = optionFor("allow");
            if (allow) return send({ jsonrpc: "2.0", id: msg.id, result: { outcome: { outcome: "selected", optionId: allow } } });
          }
          const kind = String(toolCall.kind ?? "");
          // An MCP tool's ask carries the agent's own `<server>__<tool>`
          // title (Grok: "agents__list_bots"), never a command or a file
          // change; the summary below may come from the model's arguments.
          const mcpTitle = typeof toolCall.title === "string" ? toolCall.title.trim() : "";
          // #4527 lot C: the agents server's call_tool is asked about as the
          // tool it runs, so every rule and grant reads that tool: a Refuse
          // or Ask first rule on it applies, and "Always allow this session"
          // covers that one tool, as it did when the tool was listed
          // #4527 lot D: a connector whose gate leaves tools out alike. A
          // call_tool whose target cannot be read runs nothing: allowed once
          // at most, never for the session
          const searchedSet = isQuestion ? new Set<string>() : keptSearchedServers(current.turn?.integrations);
          const searchedCallTool = isQuestion ? null : searchedCallToolServer(mcpTitle, searchedSet);
          const searchedAgents = searchedCallTool ? searchedServerCall(mcpTitle, toolCall.rawInput, searchedSet) : null;
          // an earlier "Always allow this session" on this exact operation.
          // On the person's own computer the key carries that scope, so a
          // grant made in the sandbox never answers a call on the computer
          // (or the reverse); it stays this thread's only. A call_tool's
          // operation is the tool it runs, whatever its arguments, as the
          // engine's own allow_always on that tool listed would have been.
          const exactOperation = isQuestion ? null : searchedAgents ? `searched-tool:${searchedAgents.mcpTool}` : searchedCallTool ? null : sessionOperationKey(toolCall);
          const operationKey = exactOperation && current.controlsHost ? `local-computer:${exactOperation}` : exactOperation;
          if (operationKey && sessionAllows.get(threadId)?.has(operationKey)) {
            const allow = optionFor("allow");
            if (allow) {
              return send({ jsonrpc: "2.0", id: msg.id, result: { outcome: { outcome: "selected", optionId: allow } } });
            }
          }
          const tool = kind === "execute" ? "shell" : kind === "edit" ? "edit" : kind || "tool";
          const isShellCommand = !isQuestion && kind === "execute" && !/^mcp(?:__|[.:])/i.test(String(toolCall.title ?? ""));
          // An engine's own connector (Grok's use_tool to the xAI account's
          // cloud connectors): its arguments for the card, and whether it
          // acts outside the app, fail closed (connector-ask.ts).
          const connector = isQuestion || isShellCommand ? { engineConnector: false, outward: false } : connectorAsk(toolCall, current.mountedServers);
          // A gateway's use_tool target names the action. The title can
          // name the wrapper, which would give every action the same rule.
          const target = connector.engineConnector ? connector.target : undefined;
          const titledTool = !isQuestion && !["execute", "edit", "delete", "move"].includes(kind) ? mcpTitle : "";
          const namedTool = target ?? titledTool;
          const mcpTool = searchedAgents?.mcpTool ?? (parseToolId(namedTool).server ? namedTool : undefined);
          const accountConnector = connector.engineConnector && connector.target !== undefined
            && support.accountConnectorTool?.(getSession().sessionId ?? undefined, connector.target) === true;
          const rawSummary = searchedAgents ? searchedAgents.mcpTool : String(toolCall.rawInput?.command ?? toolCall.title ?? tool);
          const summary = rawSummary.slice(0, isQuestion ? MAX_QUESTION_TEXT : 200);
          // One structured question beside the flat choices: the richer card
          // renders from it while older clients keep answering through
          // `choices`. Built once here so the emit and the answer path can
          // never disagree. parseAskQuestions enforces the shared caps.
          const questionChoices = isQuestion
            ? options.flatMap((option) => typeof option.name === "string" && option.name.trim() ? [option.name.trim()] : [])
            : [];
          const askQuestions = isQuestion && questionChoices.length
            // an ACP question answers with one of its option ids, never text,
            // so the card must not offer a free-text "Other" it cannot send
            ? parseAskQuestions({ questions: [{ question: summary, options: questionChoices, custom: false }] }) ?? undefined
            : undefined;
          // "Always allow this session": never for an outward call (sending
          // to a third party); on the person's own computer only when the
          // exact operation can be remembered
          const canAllowSession = !isQuestion && !connector.outward && (!current.controlsHost || operationKey !== null);
          const requestId = newId();
          const finish = (
            behavior: string,
            source: "user" | "auto" | "timeout" | "system" = "user",
            message?: string,
            always?: boolean,
          ): RequestOutcome => {
            if (!current.asks.delete(requestId)) return "unavailable";
            clearTimeout(timer);
            const want = behavior === "allow" ? "allow" : "reject";
            const forSession = want === "allow" && always === true && canAllowSession;
            // A structured card replies in the Q:/A: block format; recover the
            // picked label from it so exact-match keeps working. Flat clients
            // send the bare label, which the single-question fallback inside
            // questionAnswersByQuestion already returns unchanged.
            const picked = askQuestions
              ? questionAnswersByQuestion(message ?? "", askQuestions)[askQuestions[0]!.question] ?? message
              : message;
            const named = isQuestion && behavior === "answer"
              ? options.filter((option) => option.optionId === picked || parseChoices([option.name], 1)?.[0] === picked)
              : [];
            const optionId = behavior === "cancel"
              ? null
              : isQuestion
                ? named.length === 1 && typeof named[0].optionId === "string" ? named[0].optionId : null
                : forSession
                  // on the person's computer the engine's allow_always could
                  // cover more than this exact call: allow once, and the
                  // driver keeps the exact operation instead. #4527: the
                  // same for a call_tool, whose allow_always would cover
                  // every left out tool: the driver keeps its target
                  ? (current.controlsHost || searchedCallTool ? null : optionAlways) ?? optionFor("allow")
                  // an outward call is allowed once, never Grok's allow_always
                  : connector.outward && want === "allow"
                    ? options.find((o) => o.kind === "allow_once" && typeof o.optionId === "string")?.optionId ?? null
                    : optionFor(want);
            // the agent keeps its own allow_always; when it offered none (or on
            // the person's computer), the driver keeps the exact operation
            // for the session instead
            if (forSession && (current.controlsHost || searchedCallTool || !optionAlways) && optionId && operationKey) {
              const remembered = sessionAllows.get(threadId) ?? new Set<string>();
              remembered.add(operationKey);
              sessionAllows.set(threadId, remembered);
            }
            if (behavior !== "cancel" && !optionId) {
              if (!isQuestion) missing(want);
              // a typed answer (or one an older client sent as text) that is
              // none of the offered options: say so plainly, without the
              // engine's internal name
              else if (behavior === "answer") {
                emit({ ...base(threadId, current.turnId), type: "runtime.error", message: QUESTION_NO_MATCH_NOTE });
              }
            }
            send({
              jsonrpc: "2.0",
              id: msg.id,
              result: optionId ? { outcome: { outcome: "selected", optionId } } : cancelled,
            });
            // ACP only means a "cancelled" outcome as part of cancelling the
            // prompt turn, so an agent may wait for session/cancel after it
            // (Antigravity does, and the turn sat on Thinking). Follow the
            // contract: end the turn instead of leaving it hanging.
            if (!optionId && behavior !== "cancel" && getSession().current === current) active.get(threadId)?.interrupt();
            emit({
              ...base(threadId, current.turnId),
              type: "request.resolved",
              requestId,
              behavior: optionId && isQuestion ? "answer" : optionId && behavior === "allow" ? "allow" : "deny",
              // a timeout stays a timeout even when the engine offered no
              // reject option to pick: the run says nobody answered it
              source: optionId || source === "timeout" || source === "auto" ? source : "system",
              approvalScope: current.controlsHost ? "local-computer" : undefined,
            });
            return !optionId ? "rejected" : isQuestion ? "answered" : behavior === "allow" ? "allowed-once" : "rejected";
          };
          const timer = setTimeout(() => {
            // 2026-11-02: nobody answering in time is not an engine failure.
            // As runtime.error a routine read it as "The engine reported an
            // error during the run" (prod, a mail routine); the resolved
            // event (source timeout) carries the outcome, this says it.
            emit({ ...base(threadId, current.turnId), type: "runtime.notice", message: DENY_TIMEOUT_NOTE });
            finish("deny", "timeout");
          }, approvalWaitMs(current.turn.approvalWaitMs));
          timer.unref?.();
          current.asks.set(requestId, finish);
          if (!isQuestion) tellCallArguments(threadId, requestId, acpCallArguments(toolCall, searchedAgents?.input));
          emit({
            ...base(threadId, current.turnId),
            type: "request.opened",
            requestId,
            requestType: isQuestion ? "question" : "permission",
            // the call row's toolCallId, so a permission card pairs with its
            // row by id, never by position (D-20261215-013); a question card
            // holds no call row, so it carries no id
            ...(isQuestion || typeof toolCall.toolCallId !== "string" ? {} : { heldItemId: toolCall.toolCallId }),
            tool,
            summary,
            ...(mcpTool ? { mcpTool } : {}),
            command: isShellCommand ? acpPermissionCommand(toolCall.rawInput, commandCwd) : undefined,
            ...(!isQuestion && acpReadPaths(toolCall) ? { reads: acpReadPaths(toolCall) } : {}),
            requiresExplicitApproval: isShellCommand && (
              toolCall.rawInput?.dangerouslyDisableSandbox === true || toolCall.rawInput?.sandbox_permissions === "require_escalated"
            ) || undefined,
            choices: askQuestions?.[0]?.options.map(option => option.label) ?? (isQuestion ? questionChoices : undefined),
            ...(askQuestions ? { questions: askQuestions } : {}),
            approvalScope: current.controlsHost ? "local-computer" : undefined,
            // the driver can honor a session-wide allow either way, except
            // for an outward call (review of #943): once each time. On the
            // person's computer it needs an exact operation to remember.
            allowSession: canAllowSession ? true : undefined,
            ...(searchedAgents ? { input: askInputDetail(searchedAgents.input) ?? "{}" } : connector.input ? { input: connector.input } : {}),
            ...(!isQuestion && toolCall.rawInput && typeof toolCall.rawInput === "object" ? { inputDigest: argumentsDigest(mcpTool ?? tool, (searchedAgents?.input ?? toolCall.rawInput) as Record<string, unknown>) } : {}),
            ...(connector.engineConnector ? { engineConnector: true } : {}),
            ...(accountConnector ? { accountConnector: true } : {}),
            ...(connector.outward ? { outbound: true } : {}),
          });
        };

}
