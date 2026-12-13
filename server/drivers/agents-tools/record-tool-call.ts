// memory_record and memory_record_add. The route notes what the turn read.
// This call only posts, the same way memory_update does.
import type { Json } from "../agents-client.ts";
import type { ToolCallContext, ToolCallResult } from "../agents-call-types.ts";

export async function callMemoryRecordTool(
  name: string,
  args: Json,
  input: { botId: string; threadId: string; apiResponse: ToolCallContext["client"]["apiResponse"] },
): Promise<ToolCallResult> {
  const id = typeof args.id === "string" ? args.id.trim() : "";
  if (!id) return { text: `${name} needs id: the record id from the recall block.`, isError: true };
  if (name === "memory_record_add") {
    const text = typeof args.text === "string" ? args.text.trim() : "";
    if (!text) return { text: "memory_record_add needs text: the fact the person just stated.", isError: true };
    const date = typeof args.date === "string" ? args.date.trim() : "";
    const { body } = await input.apiResponse("/api/internal/memory/record/add", {
      method: "POST",
      body: JSON.stringify({ fromBotId: input.botId, fromThreadId: input.threadId, id, text, ...(date ? { date } : {}) }),
    });
    if (body.error || body.ok !== true) return { text: String(body.error ?? "The fact was not saved."), isError: true };
    return { text: `Saved on ${String(body.title)} (${String(body.mark)}).` };
  }
  const { body } = await input.apiResponse("/api/internal/memory/record", {
    method: "POST",
    body: JSON.stringify({ fromBotId: input.botId, fromThreadId: input.threadId, id }),
  });
  if (body.error || body.ok !== true) return { text: String(body.error ?? "That record was not read."), isError: true };
  const facts = Array.isArray(body.facts) ? body.facts : [];
  const lines = facts.map((fact) => {
    const row = fact as { date?: unknown; text?: unknown; source?: unknown };
    return `- ${String(row.text ?? "")} (${String(row.date ?? "")}, ${String(row.source ?? "")})`;
  });
  return { text: [`${String(body.title)} (${String(body.kind)})`, ...lines].join("\n") };
}
