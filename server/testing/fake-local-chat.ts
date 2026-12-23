// A fake model server on this machine, OpenAI-compatible, for the call's
// brain (server/voice/call-brain.ts): its tests, the end-to-end test and
// scripts/voice-call-brain-bench.ts when no real server is named. In process,
// on a loopback port. It lists one chat model and streams each answer in
// small pieces, after an optional wait and an optional piece of thinking;
// every request body it got is kept for the test to read.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeLocalChatOptions {
  /** the model id it lists (default "nimbus-mini") */
  model?: string;
  /** the answer to one request (default: two short sentences) */
  reply?: (body: FakeChatBody) => string;
  /** Request a tool instead of answering with text. */
  toolCall?: string;
  toolArguments?: Record<string, unknown>;
  /** Several, one after the other as each is answered, then the reply. */
  toolCalls?: Array<{ name: string; arguments: Record<string, unknown> }>;
  /** wait before the first piece (ms) */
  firstPieceMs?: number;
  /** thinking streamed before the answer */
  thinking?: string;
  /** wait between two pieces (ms) */
  pieceMs?: number;
  /** answer 400 to a request that carries reasoning_effort, as a strict server does */
  refuseEffort?: boolean;
  refuseTools?: boolean;
  /** cut every answer's connection before it starts, as a model server that
   * is not up does ([M-20261216-004]); the request is still recorded */
  refuseConnection?: boolean;
}

export interface FakeChatBody {
  model?: string;
  stream?: boolean;
  max_tokens?: number;
  reasoning_effort?: string;
  tools?: unknown[];
  messages?: Array<{ role: string; content: string }>;
}

export interface FakeLocalChat {
  /** base URL, with /v1 */
  url: string;
  requests: FakeChatBody[];
  /** how many times its model list was read */
  listed: () => number;
  options: FakeLocalChatOptions;
  close(): Promise<void>;
}

const DEFAULT_REPLY = "Oh, nice. It went well, thanks.";

function readJson(req: IncomingMessage): Promise<FakeChatBody> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      try { resolve(JSON.parse(raw) as FakeChatBody); } catch { resolve({}); }
    });
  });
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function startFakeLocalChat(options: FakeLocalChatOptions = {}): Promise<FakeLocalChat> {
  const requests: FakeChatBody[] = [];
  let listed = 0;
  const server: Server = createServer(async (req, res) => {
    const model = options.model ?? "nimbus-mini";
    if (req.method === "GET" && req.url?.endsWith("/models")) {
      listed += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: model, object: "model", owned_by: "local" }] }));
      return;
    }
    if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
      res.writeHead(404).end();
      return;
    }
    const body = await readJson(req);
    requests.push(body);
    if (options.refuseConnection) {
      res.destroy();
      return;
    }
    if (options.refuseTools && body.tools) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Tools are not supported.", param: "tools", code: "unsupported_parameter" } }));
      return;
    }
    if (options.refuseEffort && body.reasoning_effort !== undefined) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Unrecognized request argument supplied: reasoning_effort" } }));
      return;
    }
    let closed = false;
    res.on("close", () => { closed = true; });
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (delta: Record<string, unknown>, finish: string | null = null) =>
      res.write(`data: ${JSON.stringify({ model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    await wait(options.firstPieceMs ?? 0);
    if (closed) return;
    if (options.thinking) send({ reasoning_content: options.thinking });
    const answered = (body.messages ?? []).filter(({ role }) => role === "tool").length;
    const call = options.toolCall ? { name: options.toolCall, arguments: options.toolArguments ?? {} } : options.toolCalls?.[answered];
    if (call) {
      send({ tool_calls: [{ index: 0, id: `call_${answered + 1}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] });
    }
    const words = call ? [] : (options.reply?.(body) ?? DEFAULT_REPLY).split(/(?<= )/);
    for (const word of words) {
      if (closed) return;
      send({ content: word });
      if (options.pieceMs) await wait(options.pieceMs);
    }
    send({}, call ? "tool_calls" : "stop");
    res.write(`data: ${JSON.stringify({ model, choices: [], usage: { prompt_tokens: 120, completion_tokens: words.length } })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    listed: () => listed,
    options,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}
