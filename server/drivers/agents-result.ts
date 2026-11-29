import { redactSecretsInText } from "../redact.ts";
import { TOOL_RESULT_MAX_CHARS, TOOL_RESULT_PREVIEW_CHARS, toolResultPrefix } from "../tools/tool-results.ts";

/** Whether a saved result can be queried with JMESPath (server/tools/tool-results.ts):
 * it starts as a JSON object or array. Cheap, and never wrong about the ones
 * it declines; a whole document that fails to parse is refused by the query
 * itself, which says so and points back at offset. */
function queryable(retained: string): boolean {
  const head = retained.trimStart();
  return head.startsWith("{") || head.startsWith("[");
}

/** The operation already happened. Saving overflow must never retry it or
 * turn a successful operation into a failed MCP call. Only cache I/O is timed. */
export async function boundedAgentResult(text: string, save: (text: string, truncated: boolean) => Promise<unknown>): Promise<string> {
  if (text.length <= 24_000) return text;
  const redacted = redactSecretsInText(text);
  const prefix = toolResultPrefix(redacted, TOOL_RESULT_PREVIEW_CHARS);
  const retained = toolResultPrefix(redacted, TOOL_RESULT_MAX_CHARS);
  const truncated = retained.length < redacted.length;
  try {
    const saved = await save(retained, truncated) as { id?: unknown; truncated?: unknown } | null;
    if (!saved || typeof saved.id !== "string" || !/^r-[0-9a-f-]{36}$/.test(saved.id)) throw new Error("Invalid saved result");
    // #5657: a JSON result is queried, not paged. Naming the query route here
    // is what makes the bot reach for it instead of walking pages. Only when
    // the whole document is here: a result cut at the storage limit is no
    // longer JSON, and a query would only say so.
    const how = (!truncated && saved.truncated !== true && queryable(retained))
      ? `For a missing detail, call tool_result_read with id "${saved.id}" and a JMESPath query (e.g. "keys(@)", "length(items)", "items[0:20].{id: id, title: title}"); offset ${prefix.length} pages its raw text instead.`
      : `If a missing detail is needed, call tool_result_read with id "${saved.id}" and offset ${prefix.length}.`;
    return `${prefix}\n\n[Large tool result: showing the first ${prefix.length} characters. ${truncated || saved.truncated
      ? "Only a bounded portion was retained; the remaining tail was omitted."
      : "The remaining redacted result is temporarily saved."} ${how} It stays available for this conversation, until the conversation ends, the app restarts, or the cache needs room. Do not repeat an action just to retrieve its output.]`;
  } catch {
    return `${prefix}\n\n[Large tool result: showing the first ${prefix.length} characters. The remaining output could not be saved. The original operation was not retried. Do not repeat an action just to retrieve its output.]`;
  }
}
