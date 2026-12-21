import { saveMcpFile } from "./chat-results.ts";
import { setTimeout as delay } from "node:timers/promises";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

export function taskTool(tool: unknown): boolean {
  return record(tool) && record(tool.execution)
    && (tool.execution.taskSupport === "optional" || tool.execution.taskSupport === "required");
}

/** Poll the originating session. A task id only has meaning on that connection. */
export async function taskResult(task: Record<string, unknown>, request: (method: string, params: { taskId: string }) => Promise<unknown>, folder?: string): Promise<string> {
  if (typeof task.taskId !== "string" || !task.taskId) throw new Error("Missing task id");
  const params = { taskId: task.taskId };
  let state = task;
  while (state.status === "working" || state.status === "input_required") {
    await delay(typeof state.pollInterval === "number" && state.pollInterval > 0 ? state.pollInterval : 1000);
    const update = await request("tasks/get", params);
    if (!record(update) || update.taskId !== params.taskId) throw new Error("Invalid task response");
    state = update;
  }
  if (state.status !== "completed") return `Task ${state.status === "cancelled" ? "cancelled" : "failed"}. ${typeof state.statusMessage === "string" ? state.statusMessage : ""}`;
  const result = await request("tasks/result", params);
  if (!record(result) || !Array.isArray(result.content)) throw new Error("Invalid task result");
  const parts: string[] = [];
  for (const item of result.content) {
    const text = record(item) && typeof item.text === "string" ? item.text : await saveMcpFile(item, folder);
    if (text !== undefined) parts.push(text);
  }
  if (result.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent));
  return (result.isError ? "Tool failed. " : "") + (parts.join("\n") || "(no text result)");
}

/** A continuation never creates a thread. Ignore results for a deleted conversation. */
export function deliverInChat(
  botId: string, threadId: string, text: string,
  chat: {
    exists(botId: string, threadId: string): boolean;
    busy(botId: string, threadId: string): boolean;
    resume(botId: string, threadId: string, text: string): Promise<unknown>;
  },
): void {
  if (!chat.exists(botId, threadId)) return;
  if (chat.busy(botId, threadId)) {
    setTimeout(() => deliverInChat(botId, threadId, text, chat), 500).unref();
    return;
  }
  void chat.resume(botId, threadId, text).catch(() => console.warn("Could not deliver a connected tool result"));
}
