import { mkdtempSync, readFileSync, rmSync, watch } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProviderAdapter, SendTurnInput } from "../contracts.ts";
import type { ToolTestOutcome } from "../../shared/model-tool-test.ts";

// A private stdio mount for this turn only. The tool generates the challenge
// on invocation. Neither the prompt nor a claimed call can supply the word.
const wordServer = String.raw`
const lines = require("node:readline").createInterface({ input: process.stdin });
let word;
lines.on("line", line => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  let result;
  if (method === "initialize") {
    result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "check", version: "1" } };
  } else if (method === "tools/list") {
    result = { tools: [{ name: "word", description: "Get the test word", inputSchema: { type: "object", properties: {}, additionalProperties: false } }] };
  } else if (method === "tools/call" && params.name === "word") {
    word ??= Array.from(require("node:crypto").randomBytes(10), (byte, i) => {
      const letters = i % 2 ? "aeiou" : "bcdfghklmnprstv";
      return letters[byte % letters.length];
    }).join("");
    require("node:fs").writeFileSync(process.argv[1], word);
    result = { content: [{ type: "text", text: word }] };
  } else if (method === "ping") result = {};
  console.log(JSON.stringify({ jsonrpc: "2.0", id, ...(result ? { result } : { error: { code: -32601, message: "Unknown method" } }) }));
});
`;

export function providerFailure(error: unknown): ToolTestOutcome {
  return /timeout|timed out|deadline|idle time|did not respond in time/i.test(String(error)) ? "timeout" : "unavailable";
}

export async function testModelTools(adapter: Pick<ProviderAdapter, "capabilities" | "sendTurn" | "onEvent" | "respondToRequest" | "forgetThread" | "releaseWarmSession">,
  input: Pick<SendTurnInput, "threadId" | "model" | "access" | "principalId">, called: (word: string) => void): Promise<ToolTestOutcome> {
  const { threadId } = input;
  const folder = mkdtempSync(join(tmpdir(), "model-check-"));
  const marker = join(folder, "word");
  let word = "";
  let answer = "";
  let delta = "";
  const checkCall = () => {
    if (word) return;
    try {
      const value = readFileSync(marker, "utf8");
      if (/^[a-z]{10}$/.test(value)) {
        word = value;
        answer = delta = "";
        called(word);
      }
    } catch { /* The tool has not answered yet. */ }
  };
  const watcher = watch(folder, checkCall);
  let finish!: (outcome: ToolTestOutcome) => void;
  const done = new Promise<ToolTestOutcome>((resolve) => { finish = resolve; });
  const unsubscribe = adapter.onEvent((event) => {
    if (event.threadId !== threadId) return;
    if (event.type === "request.opened" && event.requestId) {
      const allow = event.requestType === "permission" && /^(?:mcp__)?check__word$/.test(event.mcpTool ?? event.tool);
      void adapter.respondToRequest(threadId, event.requestId, { behavior: allow ? "allow" : "deny" })
        .catch(() => finish("unavailable"));
    }
    if (event.type === "runtime.error" && event.terminal !== false) finish(providerFailure(event.message));
    if (event.type === "session.model-fallback" || event.type === "session.exited") finish("unavailable");
    if (event.type === "content.delta" && event.streamKind === "assistant_text" && !event.synthetic) {
      if (!delta) checkCall();
      delta += event.delta;
    }
    if (event.type === "item.completed" && event.itemType === "assistant_text" && !event.synthetic) {
      checkCall();
      answer = event.text;
      delta = "";
    }
    if (event.type === "turn.completed") {
      checkCall();
      if (!event.ok) finish(providerFailure(event.stopReason));
      else if (!word) finish("noCall");
      else finish((delta || answer).toLowerCase().split(/[^a-z]+/).includes(word) ? "passed" : "unused");
    }
  });
  try {
    // Leave first-byte and idle deadlines to the selected turn driver.
    await adapter.sendTurn({
      ...input, cwd: folder, withholdHostTools: adapter.capabilities.withholdsHostTools === true, keepWarm: false,
      text: "Call the word tool once. What word did it return? Reply with that word.",
      toolScope: { allow: ["mcp:check:word"] },
      integrations: { custom: { check: { command: process.execPath, args: ["-e", wordServer, marker], env: { ELECTRON_RUN_AS_NODE: "1" } } } },
    });
    return await done;
  } catch (error) {
    return providerFailure(error);
  } finally {
    unsubscribe();
    watcher.close();
    adapter.releaseWarmSession?.(threadId);
    adapter.forgetThread?.(threadId, "thread");
    rmSync(folder, { recursive: true, force: true });
  }
}
