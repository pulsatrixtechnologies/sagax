/** ACP session/update stream: assistant text, tools, usage. */
import { acpOffersMode } from "./config-options.ts";
import { isCwTool } from "../../../shared/cw-widgets/tool-call.ts";
import { isMailboxTool } from "../../../shared/mailbox-user.ts";
import { readUseToolCall } from "../../../shared/mcp-gateway-call.ts";
import { searchedServerCall, toolIdOf } from "../../../shared/searched-tool-call.ts";
import { keptSearchedServers } from "../../mcp/mcp-gate-search.ts";
import { isOwnScreenToolName, ownScreenMounts } from "../../mcp/mcp-tool-images.ts";
import { cwToolResult, commandSummary, toolDetailPreview } from "../../tools/tool-summary.ts";
import { acpWrittenFiles, filesField } from "../../threads/thread-files.ts";
import { acpLateToolInput, acpToolEndEvents } from "./tool-items.ts";
import { allocUnkeyedToolSeq, nextUnkeyedToolId, trackRunningTool } from "./helpers.ts";
import { noteTurnActivity, noteTurnShown } from "./turn-latency.ts";
import { advertisedCommands } from "./steer.ts";
import type { AcpSession, AcpSupport, AcpTurn } from "./types.ts";

export type StreamHandlerDeps = {
  support: AcpSupport;
  threadId: string;
  /** Live session record; set once the AcpSession object exists. */
  getSession: () => AcpSession;
  emit: (event: any) => void;
  base: (threadId: string, turnId: string) => Record<string, unknown>;
  ACP_COMPACTION_COLLAPSE_RATIO: number;
};

export function createStreamHandlers(deps: StreamHandlerDeps) {
  const { support, threadId, getSession, emit, base, ACP_COMPACTION_COLLAPSE_RATIO } = deps;

        const noteContextUsage = (current: AcpTurn, used: unknown, size?: unknown) => {
          if (typeof used !== "number" || !(used > 0)) return;
          if (current.state.usagePeak !== null && used < current.state.usagePeak * ACP_COMPACTION_COLLAPSE_RATIO) {
            current.state.usageCompacted = true;
          }
          if (current.state.usagePeak === null || used > current.state.usagePeak) current.state.usagePeak = used;
          current.state.usageLast = used;
          if (typeof size === "number" && size > 0) current.state.usageSize = size;
        };
        const handleNotification = (msg: any) => {
          // A support whose agent reports no usage_update gives the context
          // size another way: Grok's per-round usage (the whole prompt of the
          // round, cached part included) is what fills its window now. Sagax
          // folds the thread on it (server/context/context-budget.ts).
          const roundUsed = support.roundContextUsage?.(msg);
          if (roundUsed !== undefined) {
            const current = getSession().current;
            if (current && current.state.promptSent && !current.state.settled && msg.params?._meta?.isReplay !== true) {
              noteContextUsage(current, roundUsed);
            }
            return;
          }
          // Vendor side-channels (e.g. grok's `_x.ai/*`) are teed to the
          // native log but never normalized: the prompt result is the settle.
          if (msg.method !== "session/update") return;
          const p = msg.params ?? {};
          if (p._meta?.isReplay === true) return;
          const session = getSession();
          session.commands = advertisedCommands(p.update) ?? session.commands;
          const current = session.current;
          if (support.driverKind === "antigravityAgent" && p.update?.sessionUpdate === "config_option_update" &&
              session.sessionId && p.sessionId === session.sessionId && Array.isArray(p.update.configOptions)) {
            session.sessionConfigResult = { ...session.sessionConfigResult, configOptions: p.update.configOptions };
            current?.turn.antigravityReview?.offer(acpOffersMode(p.update.configOptions, "auto"));
            return;
          }
          if (support.modelVariants && p.update?.sessionUpdate === "config_option_update") {
            if (!session.sessionId || p.sessionId !== session.sessionId) return;
            if (current && !current.state.settled) current.receiveModelVariants(p.update);
            else if (Array.isArray(p.update.configOptions)) {
              session.sessionConfigResult = { ...session.sessionConfigResult, configOptions: p.update.configOptions };
            }
            return;
          }
          if (current && ["agent_message_chunk", "agent_thought_chunk", "tool_call", "tool_call_update", "plan"].includes(p.update?.sessionUpdate)) {
            current.state.startupActivity = true;
            // upstream #3752: a held ACK (promptUnreachedModel) is released by the first sign of life.
            if (current.state.promptSent) { current.state.promptActivity = true; current.acknowledge(); }
            noteTurnActivity(current.latency, p.update.sessionUpdate, Date.now(), p.update);
          }
          if (!current || !current.state.promptSent) return;
          const u = p.update ?? {};
          if (u.sessionUpdate === "agent_message_chunk" && typeof u.content?.text === "string" && current.steering?.swallow(u.content.text)) return;
          const finished = u.status === "completed" || u.status === "failed";
          // A mail call's name and arguments, kept until it ends, so a vendor
          // 403 on another mailbox can say to retry on /me (#1943).
          const noteMailboxCall = () => {
            if (typeof u.toolCallId !== "string" || !u.toolCallId) return;
            const previous = current.mailboxCalls?.get(u.toolCallId);
            const rawInput = u.rawInput !== undefined ? u.rawInput : previous?.input;
            const title = typeof u.title === "string" ? u.title : undefined;
            const useTool = readUseToolCall(rawInput, { title: title ?? previous?.tool, meta: u._meta });
            const tool = useTool?.id ?? title ?? previous?.tool;
            if (!isMailboxTool(tool)) return;
            const input = useTool ? useTool.args : rawInput;
            (current.mailboxCalls ??= new Map()).set(u.toolCallId, {
              tool,
              input: input !== undefined ? input : previous?.input,
            });
          };
          // Ends one tool item once: its bookkeeping, its completion and the images its result carries.
          const toolEnded = (itemId: string | undefined) => {
            current.state.producedItem = true;
            const keyed = typeof u.toolCallId === "string" && u.toolCallId ? u.toolCallId : undefined;
            if (itemId !== undefined && current.endedToolIds.has(itemId)) return;
            if (support.onToolCompleted && keyed) {
              const rawInput = u.rawInput ?? current.toolInputs?.get(keyed);
              current.toolInputs?.delete(keyed);
              if (u.status === "completed" && rawInput !== undefined) {
                try { support.onToolCompleted({ botId: current.turn.botId, rawInput }); } catch { /* bookkeeping only */ }
              }
            }
            const fields = u.status === "completed" && keyed ? cwToolResult(current.cwToolNames?.get(keyed), u.rawOutput ?? u.content) : {};
            if (keyed) current.cwToolNames?.delete(keyed);
            const mailbox = keyed ? current.mailboxCalls?.get(keyed) : undefined;
            if (keyed) current.mailboxCalls?.delete(keyed);
            // #3126: grok sends use_tool's arguments only on a later update, so the start
            // read "{}". Carry the real arguments on the completion when they differ.
            const lateInput = keyed ? lateToolInput(keyed) : undefined;
            // The app's own screen/computer/browser captures never join the chat.
            const own = { ids: current.ownScreenToolIds ?? new Set<string>(), servers: ownScreenMounts(current.mountedServers ?? []) };
            for (const event of acpToolEndEvents(u, itemId, current.endedToolIds, fields, mailbox, own)) {
              const withInput = lateInput !== undefined && event.itemType === "tool" ? { ...event, ...lateInput } : event;
              emit({ ...base(threadId, current.turnId), ...withInput });
            }
          };
          // The arguments a call ended with, when they differ from what its start showed.
          const lateToolInput = (keyed: string): { input: string; inputDigest: string } | undefined => {
            const call = current.toolCalls?.get(keyed);
            current.toolCalls?.delete(keyed);
            return call ? acpLateToolInput(call, u.rawInput, u._meta) : undefined;
          };
          switch (u.sessionUpdate) {
            case "agent_message_chunk": {
              const content = u.content;
              const delta = content?.text;
              if (content?.type === "image" && typeof content.data === "string" && content.data) {
                current.flushAssistantText();
                current.state.producedItem = true;
                current.state.producedReply = true;
                emit({
                  ...base(threadId, current.turnId),
                  type: "item.completed",
                  itemType: "assistant_image",
                  data: content.data,
                  alt: "Generated image",
                });
              } else if (typeof delta === "string" && delta) {
                current.state.text += delta;
                const trimmed = current.state.text.trimStart();
                if (!trimmed.startsWith("<SYSTEM_MESSAGE") &&
                    !trimmed.startsWith("The following is a <SYSTEM_MESSAGE") &&
                    !trimmed.startsWith("<SYSTEM_NOTIFICATION")) {
                  emit({ ...base(threadId, current.turnId), type: "content.delta", streamKind: "assistant_text", delta });
                  noteTurnShown(current.latency, Date.now());
                }
              }
              break;
            }
            case "agent_thought_chunk": {
              const delta = u.content?.text;
              if (typeof delta === "string" && delta) {
                emit({ ...base(threadId, current.turnId), type: "content.delta", streamKind: "reasoning_text", delta });
              }
              break;
            }
            case "tool_call": {
              current.flushAssistantText();
              noteMailboxCall();
              trackRunningTool(current, u, "pending");
              if (support.onToolCompleted && typeof u.toolCallId === "string" && u.rawInput !== undefined) {
                (current.toolInputs ??= new Map()).set(u.toolCallId, u.rawInput);
              }
              // Grok's use_tool reads as the MCP tool it runs, not "Use Tool"
              const useTool = readUseToolCall(u.rawInput, { title: u.title, meta: u._meta });
              // #4527 lot C: the agents server's call_tool reads as the tool it
              // runs; lot D: a connector's whose gate leaves tools out too
              const searched = !useTool ? searchedServerCall(u.title, u.rawInput, keptSearchedServers(current.turn?.integrations)) : null;
              const toolTitle = useTool?.id ?? searched?.mcpTool ?? (typeof u.title === "string" ? u.title : undefined);
              if (typeof u.toolCallId === "string" && toolTitle && isCwTool(toolTitle)) {
                (current.cwToolNames ??= new Map()).set(u.toolCallId, toolTitle);
              }
              // ACP can send a tool_call already marked completed or failed (a denied permission, say) with no
              // tool_call_update after it: end it here, and keep an unkeyed one out of the queue running calls pair by.
              const itemId = (typeof u.toolCallId === "string" && u.toolCallId) ? u.toolCallId
                : finished ? `acp-tool-unkeyed-${allocUnkeyedToolSeq()}` : nextUnkeyedToolId(current);
              // Record the app's own screen/computer/browser call now: its end
              // update may carry no title, and the chat must get no capture.
              if (isOwnScreenToolName(toolTitle ?? u.title, ownScreenMounts(current.mountedServers ?? []))) {
                (current.ownScreenToolIds ??= new Set<string>()).add(itemId);
              }
              const startInput = toolDetailPreview(useTool ? useTool.args : searched ? searched.input : u.rawInput);
              if (typeof u.toolCallId === "string" && u.toolCallId) {
                (current.toolCalls ??= new Map()).set(u.toolCallId, {
                  title: typeof u.title === "string" ? u.title : undefined, start: startInput, raw: u.rawInput,
                });
              }
              emit({
                ...base(threadId, current.turnId),
                type: "item.started",
                itemType: "tool",
                itemId,
                title: String(useTool?.id ?? searched?.mcpTool ?? u.rawInput?.command ?? u.title ?? "tool").slice(0, 80),
                ...(searched ? { tool: searched.id } : {}),
                // #4720: the whole id, which the 80-character title may cut (a long gateway name)
                ...(!searched && useTool && useTool.id.length > 80 && toolIdOf(useTool.id) ? { tool: toolIdOf(useTool.id)! } : {}),
                summary: commandSummary(useTool ? useTool.args : searched ? searched.input : u.rawInput),
                input: startInput,
                ...filesField(acpWrittenFiles(u)),
              });
              if (finished) toolEnded(itemId);
              break;
            }
            case "tool_call_update": {
              noteMailboxCall();
              trackRunningTool(current, u);
              // grok 1.0.62 sends use_tool's arguments on a later update: keep
              // them for the permission ask that may follow (#1931)
              if (!finished && support.onToolCompleted && typeof u.toolCallId === "string" && u.rawInput !== undefined) {
                (current.toolInputs ??= new Map()).set(u.toolCallId, u.rawInput);
              }
              const call = typeof u.toolCallId === "string" ? current.toolCalls?.get(u.toolCallId) : undefined;
              if (call) {
                if (u.rawInput !== undefined) call.raw = u.rawInput;
                const locations = Array.isArray(u.locations) && u.locations.length ? u.locations : undefined;
                const raw = u.rawInput ?? locations;
                if (raw !== undefined) {
                  const detail = acpLateToolInput(call, raw, u._meta);
                  if (detail && detail.input !== "{}") {
                    emit({ ...base(threadId, current.turnId), type: "item.updated", itemType: "tool",
                      itemId: u.toolCallId, input: detail.input });
                  }
                }
              }
              // The queued synthetic id belongs to the call's terminal update:
              // an in_progress update of an unkeyed call must not consume it,
              // or the end would go out with no itemId and the row would hang.
              // The queued synthetic id belongs to the call's terminal update:
              // an in_progress update of an unkeyed call must not consume it,
              // or the end would go out with no itemId and the row would hang.
              const endId = (typeof u.toolCallId === "string" && u.toolCallId) ? u.toolCallId
                : finished ? current.unkeyedToolIds.shift() : undefined;
              // The end update may be the first to carry the namespaced title.
              if (endId !== undefined && isOwnScreenToolName(u.title, ownScreenMounts(current.mountedServers ?? []))) {
                (current.ownScreenToolIds ??= new Set<string>()).add(endId);
              }
              if (finished) toolEnded(endId);
              break;
            }
            case "usage_update": {
              // opencode 1.18 sends `used` flat; ignore non-positive reports
              noteContextUsage(current, u.used ?? u.usage?.used, u.size ?? u.usage?.size);
              break;
            }
          }
        };


  return { noteContextUsage, handleNotification };
}
