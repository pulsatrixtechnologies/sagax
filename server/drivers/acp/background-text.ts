// One tool-free ACP exchange for memory upkeep: spawn the engine's own CLI,
// initialize, sign in, open a fresh session with no MCP servers in an empty
// folder, send one prompt and return the text it answers. Nothing here reuses
// a chat's process or session, so a capture never lands in a conversation's
// history, and the prompt reaches only the provider the bot already uses.
//
// It fails closed: any request from the agent (a permission, a file read, a
// terminal) is refused and ends the call, and so does any tool call the agent
// reports, before its result is read. The caller keeps its own timeout too.
import type { TextGenerationOptions, TextGenerationUsage } from "../../contracts.ts";
import type { killCliTree, spawnCli } from "../../procs.ts";
import type { AcpSupport } from "./types.ts";
import { acpRpcError, acpSignInStderr } from "./helpers.ts";
import { promptUsageTotals } from "./prompt-usage.ts";

export const BACKGROUND_TEXT_TIMEOUT_MS = 120_000;
/** More than any capture, organize or contradiction answer needs. */
export const BACKGROUND_TEXT_MAX_CHARS = 200_000;
const MAX_STDOUT_BYTES = 4_000_000;

export interface AcpOneShotInput {
  displayName: string;
  spawn: typeof spawnCli;
  kill: typeof killCliTree;
  command: string;
  argv: string[];
  env: Record<string, string | undefined>;
  cwd: string;
  prompt: string;
  /** The model usage is booked to when the session names none. */
  defaultModel: string;
  /** The auth method to call, or null for none. */
  pickAuthMethod: (methods: Array<{ id?: string }>) => string | null;
  /** True when a failed or missing auth method must stop the call. */
  authRequired: boolean | "if-requested";
  loginNote: string;
  signInRequest?: AcpSupport["signInRequest"];
  sessionSetupParams?: AcpSupport["sessionSetupParams"];
  /** Sent as `clientCapabilities._meta` on initialize (AcpSupport.clientCapabilitiesMeta). */
  clientCapabilitiesMeta?: Record<string, unknown>;
  /** Per-session settings (mode, model) between session/new and the prompt. */
  configure?: (ctx: { request: (method: string, params: unknown, timeoutMs?: number) => Promise<any>; sessionId: string; session: any }) => Promise<unknown>;
  /** Who this one-shot says it is. Memory upkeep and permission review differ. */
  clientName?: string;
  options?: TextGenerationOptions;
  timeoutMs?: number;
}

const REFUSAL = "Sagax background text allows no tools, files, terminals or approvals.";

export function runAcpOneShot(input: AcpOneShotInput): Promise<string> {
  const { signal, onUsage } = input.options ?? {};
  const name = input.displayName;
  if (signal?.aborted) return Promise.reject(new Error(`${name} background call aborted`));
  return new Promise<string>((resolve, reject) => {
    const child = input.spawn(input.command, input.argv, { cwd: input.cwd, env: input.env, stdio: ["pipe", "pipe", "pipe"] });
    let settled = false;
    let buffer = "";
    let received = 0;
    let output = "";
    let sessionId: string | null = null;
    let model: string | undefined;
    let usage: TextGenerationUsage | undefined;
    let nextId = 1;
    const pending = new Map<number, { method: string; resolve: (value: any) => void; reject: (error: Error) => void }>();

    const finish = async (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      for (const waiter of pending.values()) waiter.reject(error ?? new Error(`${name} background call closed`));
      pending.clear();
      // The caller removes the session folder: Windows keeps it locked until
      // the process exits, including on refusal and abort.
      await input.kill(child).catch(() => undefined);
      if (!error && usage) {
        try {
          onUsage?.(usage);
        } catch {
          error = new Error(`${name} usage callback failed`);
        }
      }
      if (error) reject(error);
      else if (!output.trim()) reject(new Error(`${name} background call returned no text`));
      else resolve(output.trim());
    };
    const abort = () => finish(new Error(`${name} background call aborted`));
    const timer = setTimeout(() => finish(new Error(`${name} background call timed out`)), input.timeoutMs ?? BACKGROUND_TEXT_TIMEOUT_MS);
    timer.unref?.();

    const send = (message: unknown) => {
      if (settled) return;
      try {
        child.stdin.write(`${JSON.stringify(message)}\n`);
      } catch {
        // the close handler reports a dead child
      }
    };
    const request = (method: string, params: unknown): Promise<any> => new Promise((ok, fail) => {
      if (settled) return fail(new Error(`${name} background call closed`));
      const id = nextId++;
      pending.set(id, { method, resolve: ok, reject: fail });
      send({ jsonrpc: "2.0", id, method, params });
    });

    const onMessage = (msg: any) => {
      if (msg?.id !== undefined && msg.method === undefined) {
        const waiter = pending.get(msg.id);
        pending.delete(msg.id);
        if (!waiter) return;
        if (msg.error) {
          if (input.signInRequest?.rpcError(msg.error)) {
            input.signInRequest.required(input.env);
            waiter.reject(new Error(input.loginNote));
            return;
          }
          // Grok puts the real cause in error.data under a bare "Internal
          // error" (a 402 used-up balance, a rate limit, a model refusal).
          // Keep it, as a turn does (acpRpcError), so the log says what the
          // provider answered and the turn's verdict reads a limit or credit.
          const cause = acpRpcError(msg.error, waiter.method);
          waiter.reject(Object.assign(new Error(`${name} background ${cause.message.slice(0, 400)}`), {
            code: (cause as Error & { code?: unknown }).code,
            data: (cause as Error & { data?: unknown }).data,
          }));
        } else waiter.resolve(msg.result);
        return;
      }
      if (msg?.id !== undefined && typeof msg.method === "string") {
        // the agent asked us for something: refuse it, and stop
        send(msg.method === "session/request_permission"
          ? { jsonrpc: "2.0", id: msg.id, result: { outcome: { outcome: "cancelled" } } }
          : { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: REFUSAL } });
        finish(new Error(`${name} background call asked for ${msg.method}, which it may not use`));
        return;
      }
      if (msg?.method !== "session/update") return;
      if (sessionId !== null && msg.params?.sessionId !== undefined && msg.params.sessionId !== sessionId) return;
      const update = msg.params?.update;
      const kind = update?.sessionUpdate;
      if (kind === "tool_call" || kind === "tool_call_update") {
        finish(new Error(`${name} background call tried to use a tool`));
        return;
      }
      if (kind === "agent_message_chunk") {
        const text = update?.content?.text;
        if (typeof text !== "string") return;
        output += text;
        if (output.length > BACKGROUND_TEXT_MAX_CHARS) finish(new Error(`${name} background answer exceeded its limit`));
      }
    };

    child.stdout.setEncoding("utf8");
    if (input.signInRequest) {
      const request = input.signInRequest;
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", acpSignInStderr(request.stderrLine, () => {
        request.required(input.env);
        void finish(new Error(input.loginNote));
      }));
    } else child.stderr.resume();
    child.on("error", (error) => finish(error instanceof Error ? error : new Error(String(error))));
    child.on("close", (code) => finish(new Error(`${name} background process exited ${code ?? "on a signal"}`)));
    child.stdout.on("data", (chunk: string) => {
      if (settled) return;
      received += chunk.length;
      if (received > MAX_STDOUT_BYTES) return finish(new Error(`${name} background output exceeded its limit`));
      buffer += chunk;
      let newline: number;
      while (!settled && (newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (!line.trim()) continue;
        let msg: unknown;
        try {
          msg = JSON.parse(line);
        } catch {
          // agents print banners and logs on stdout; only JSON lines count
          continue;
        }
        onMessage(msg);
      }
    });
    signal?.addEventListener("abort", abort, { once: true });

    (async () => {
      const init = await request("initialize", {
        protocolVersion: 1,
        clientInfo: { name: input.clientName ?? "openmausbot_memory", version: "1" },
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          ...(input.clientCapabilitiesMeta ? { _meta: input.clientCapabilitiesMeta } : {}),
        },
      });
      const methods: Array<{ id?: string }> = Array.isArray(init?.authMethods) ? init.authMethods : [];
      const methodId = input.pickAuthMethod(methods);
      if (methodId) {
        try {
          await request("authenticate", { methodId });
        } catch {
          if (input.authRequired) throw new Error(input.loginNote);
        }
      } else if (input.authRequired === true) {
        throw new Error(input.loginNote);
      }
      const session = await request("session/new", { cwd: input.cwd, mcpServers: [], ...input.sessionSetupParams?.(init) });
      if (typeof session?.sessionId !== "string") throw new Error(`${name} background session/new returned no sessionId`);
      sessionId = session.sessionId;
      model = typeof session?.models?.currentModelId === "string" ? session.models.currentModelId
        : typeof init?._meta?.modelState?.currentModelId === "string" ? init._meta.modelState.currentModelId : undefined;
      await input.configure?.({ request: (method, params) => request(method, params), sessionId: session.sessionId, session });
      const result = await request("session/prompt", { sessionId, prompt: [{ type: "text", text: input.prompt }] });
      const reported = result?.usage ?? result?._meta ?? {};
      const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);
      const hasInput = count(reported.inputTokens) !== undefined, hasOutput = count(reported.outputTokens) !== undefined;
      if (hasInput || hasOutput) {
        // Cache reads ride beside inputTokens on some agents: the whole prompt
        // is `input`, with `cachedInput` naming its cached part, the same
        // computation as the chat turn (prompt-usage.ts). A normalized total
        // that overflowed falls back to the reported counts.
        const totals = promptUsageTotals({
          input: count(reported.inputTokens), output: count(reported.outputTokens),
          cachedRead: count(reported.cachedReadTokens), total: count(reported.totalTokens),
        });
        const finite = (value: number | undefined) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
        usage = {
          model: model ?? input.defaultModel,
          input: hasInput ? finite(totals.input) ?? count(reported.inputTokens) : undefined,
          output: hasOutput ? finite(totals.output) ?? count(reported.outputTokens) : undefined,
          ...(hasInput && finite(totals.input) !== undefined && finite(totals.cachedInput) !== undefined
            ? { cachedInput: totals.cachedInput } : {}),
        };
      }
      if (result?.stopReason !== "end_turn") throw new Error(`${name} background call stopped: ${String(result?.stopReason ?? "unknown")}`);
      finish();
    })().catch((error: unknown) => finish(error instanceof Error ? error : new Error(String(error))));
  });
}
