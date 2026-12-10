import { Duplex } from "node:stream";
import { describe, expect, it } from "vitest";

import { SandboxStdioRelay } from "./sandbox-stdio-mcp.ts";
import type { SandboxStdioSpec } from "./sandboxd-core.ts";
import { stdioStartLogFragment } from "./stdio-mcp-start-detail.ts";
import { personalStdioRelayRequest } from "../user-sandbox-proxy.ts";

/** A tiny MCP server on a stream: answers initialize, tools/list and
 * tools/call, asks its client for roots once, and records what it read. */
function fakeServer(seen: unknown[], options: { refuse?: string } = {}): Duplex {
  let buffer = "";
  const stream: Duplex = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) {
      buffer += chunk.toString();
      let newline: number;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const frame = JSON.parse(buffer.slice(0, newline)) as { id?: number; method?: string; params?: { name?: string } };
        buffer = buffer.slice(newline + 1);
        seen.push(frame);
        const reply = (value: unknown) => stream.push(`${JSON.stringify(value)}\n`);
        if (frame.method === "initialize") {
          reply({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info" } });
          reply({ jsonrpc: "2.0", id: 900, method: "roots/list" });
          reply({ jsonrpc: "2.0", id: frame.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake" } } });
        } else if (frame.method === "tools/list") {
          reply({ jsonrpc: "2.0", id: frame.id, result: { tools: [{ name: "whoami", inputSchema: { type: "object" } }] } });
        } else if (frame.method === "tools/call") {
          setTimeout(() => reply({ jsonrpc: "2.0", id: frame.id, result: { content: [{ type: "text", text: `called ${frame.params?.name}` }] } }), 5);
        }
      }
      callback();
    },
  });
  if (options.refuse) stream.push(`${JSON.stringify({ sagaxStdioError: options.refuse, message: "too many MCP servers are running in this environment" })}\n`);
  return stream;
}

const spec: SandboxStdioSpec = { argv: ["npx", "-y", "server"], env: { TOKEN: "t" } };
const base = { principalId: "pr_a", botId: "bot-1", threadId: "t-1", server: "tools", spec };

describe("SandboxStdioRelay", () => {
  it("relays requests and answers through one process per person, server and thread", async () => {
    const opened: Array<{ principalId: string; spec: SandboxStdioSpec }> = [];
    const seen: unknown[] = [];
    const relay = new SandboxStdioRelay({ open: async (principalId, given) => { opened.push({ principalId, spec: given }); return fakeServer(seen); } });
    const init = await relay.relay({ ...base, frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } });
    expect(init).toMatchObject({ id: 1, result: { serverInfo: { name: "fake" } } });
    expect(await relay.relay({ ...base, frame: { jsonrpc: "2.0", method: "notifications/initialized" } })).toBeNull();
    const [listed, called] = await Promise.all([
      relay.relay({ ...base, frame: { jsonrpc: "2.0", id: 2, method: "tools/list" } }),
      relay.relay({ ...base, frame: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "whoami" } } }),
    ]);
    expect(listed).toMatchObject({ id: 2, result: { tools: [{ name: "whoami" }] } });
    expect(called).toMatchObject({ id: 3, result: { content: [{ text: "called whoami" }] } });
    expect(opened).toEqual([{ principalId: "pr_a", spec }]);
    // the server's own request to its client was answered "not supported"
    expect(seen).toContainEqual({ jsonrpc: "2.0", id: 900, error: { code: -32601, message: "Not supported by Sagax." } });
    // another person gets a process of their own
    await relay.relay({ ...base, principalId: "pr_b", frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } });
    expect(opened.map((entry) => entry.principalId)).toEqual(["pr_a", "pr_b"]);
    expect(relay.size).toBe(2);
    expect(relay.lastUsed("pr_a", "tools")).toEqual(expect.any(Number));
    expect(relay.lastUsed("pr_a", "other")).toBeUndefined();
    expect(relay.lastUsed("pr_nobody")).toBeUndefined();
    relay.closePerson("pr_a");
    expect(relay.lastUsed("pr_a", "tools")).toBeUndefined();
    expect(relay.size).toBe(1);
    relay.stop();
  });

  it("starts a new process when the engine initializes again or the command changes", async () => {
    let opens = 0;
    const relay = new SandboxStdioRelay({ open: async () => { opens += 1; return fakeServer([]); } });
    await relay.relay({ ...base, frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } });
    await relay.relay({ ...base, frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } });
    await relay.relay({ ...base, spec: { argv: ["other"] }, frame: { jsonrpc: "2.0", id: 2, method: "tools/list" } });
    expect(opens).toBe(3);
    relay.stop();
  });

  it("says why the environment refused to start the command", async () => {
    const relay = new SandboxStdioRelay({ open: async () => fakeServer([], { refuse: "busy" }) });
    await expect(relay.relay({ ...base, frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } })).rejects.toMatchObject({ code: "busy" });
    relay.stop();
  });

  it("keeps the exit code and a scrubbed stderr tail when the process stops before its first answer", async () => {
    const SECRET = "sk-relay-secret-value-999999";
    const secretSpec: SandboxStdioSpec = { argv: ["npx", "-y", "server"], env: { TOKEN: SECRET } };
    const dying = () => {
      const stream = new Duplex({ read() {}, write(_chunk, _encoding, callback) { callback(); } });
      setTimeout(() => {
        // Ended frame first (same order as sandboxd-docker), then destroy so
        // the relay's close("exited") sees endDetail.
        stream.push(`${JSON.stringify({ sagaxStdioEnded: true, exitCode: 127, stderr: `missing\ntoken ${SECRET}\ncommand not found: demo-bin\n` })}\n`);
        stream.destroy();
      }, 1);
      return stream;
    };
    const failures: Array<{ message: string; detail: { status: string; tail?: string }; log: string }> = [];
    const relay = new SandboxStdioRelay({
      open: async () => dying(),
      onStartFailure: ({ error, detail, endDetail, secrets }) => {
        failures.push({
          message: error.message,
          detail,
          log: endDetail ? stdioStartLogFragment(endDetail, secrets ?? []) : error.message.split("\n")[0]!,
        });
      },
    });
    await expect(relay.relay({
      ...base, spec: secretSpec,
      frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    })).rejects.toMatchObject({ message: expect.stringContaining("exit code 127") });
    expect(failures[0]?.message).toContain("command not found: demo-bin");
    expect(failures[0]?.message).toContain("[redacted]");
    expect(failures[0]?.message).not.toContain(SECRET);
    expect(failures[0]?.detail).toEqual({
      status: "exit code 127",
      tail: expect.stringContaining("command not found: demo-bin"),
    });
    expect(failures[0]?.log).toMatch(/^exit 127: /);
    expect(failures[0]?.log).toContain("missing");
    expect(failures[0]?.log).not.toContain(SECRET);
    expect(relay.startFailureDetail("pr_a", "tools", secretSpec)).toEqual({
      status: "exit code 127",
      tail: expect.stringContaining("command not found: demo-bin"),
    });
    expect(relay.startFailureDetail("pr_a", "tools", secretSpec)?.tail).not.toContain(SECRET);
    relay.stop();
  });

  it("marks a server that stops before its first answer once, and does not start it again for 30 min (#3181)", async () => {
    let now = 0;
    let opens = 0;
    const failures: string[] = [];
    const dying = () => {
      const stream = new Duplex({ read() {}, write(_chunk, _encoding, callback) { callback(); } });
      setTimeout(() => stream.destroy(), 1);
      return stream;
    };
    let factory: () => Duplex = dying;
    const relay = new SandboxStdioRelay({ open: async () => { opens += 1; return factory(); }, now: () => now, onStartFailure: ({ server }) => failures.push(server) });
    const init = (threadId: string) => relay.relay({ ...base, threadId, frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } });
    await expect(init("t-1")).rejects.toMatchObject({ message: expect.stringContaining("stopped (exited)") });
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(true);
    // the next turns (other threads) get the same answer without a new process
    await expect(init("t-2")).rejects.toMatchObject({ code: "stopped" });
    await expect(init("t-3")).rejects.toMatchObject({ code: "stopped" });
    expect(opens).toBe(1);
    expect(failures).toEqual(["tools"]);
    // another person, or a changed command, is not concerned
    expect(relay.startFailed("pr_b", "tools", spec)).toBe(false);
    expect(relay.startFailed("pr_a", "tools", { ...spec, argv: ["npx", "-y", "server@2"] })).toBe(false);
    // after 30 min it is tried again; an answer clears the mark
    now = 30 * 60_000;
    factory = () => fakeServer([]);
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(false);
    await expect(init("t-4")).resolves.toMatchObject({ id: 1 });
    expect(opens).toBe(2);
    relay.stop();
  });

  it("never marks a refusal of the environment itself (busy, paused): the next frame opens again (#3181)", async () => {
    let refuse: string | undefined = "busy";
    let opens = 0;
    const failures: string[] = [];
    const relay = new SandboxStdioRelay({ open: async () => { opens += 1; return fakeServer([], refuse ? { refuse } : {}); }, onStartFailure: ({ server }) => failures.push(server) });
    const init = (threadId: string) => relay.relay({ ...base, threadId, frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } });
    await expect(init("t-1")).rejects.toMatchObject({ code: "busy" });
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(false);
    refuse = "paused";
    await expect(init("t-2")).rejects.toMatchObject({ code: "paused" });
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(false);
    refuse = undefined;
    await expect(init("t-3")).resolves.toMatchObject({ id: 1 });
    expect(opens).toBe(3);
    expect(failures).toEqual([]);
    relay.stop();
  });

  it("marks a refusal of the command itself (bad_stdio, too_large)", async () => {
    for (const code of ["bad_stdio", "too_large"]) {
      const relay = new SandboxStdioRelay({ open: async () => fakeServer([], { refuse: code }) });
      await expect(relay.relay({ ...base, frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } })).rejects.toMatchObject({ code });
      expect(relay.startFailed("pr_a", "tools", spec)).toBe(true);
      relay.stop();
    }
  });

  it("keeps one mark per command: two servers of the same name do not clear each other", async () => {
    const other: SandboxStdioSpec = { ...spec, argv: ["npx", "-y", "other"] };
    const relay = new SandboxStdioRelay({ open: async (_principal, given) => fakeServer([], given.argv[2] === "other" ? {} : { refuse: "bad_stdio" }) });
    const init = (threadId: string, given: SandboxStdioSpec) => relay.relay({ ...base, threadId, spec: given, frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } });
    await expect(init("t-1", spec)).rejects.toMatchObject({ code: "bad_stdio" });
    expect(relay.startFailed("pr_a", "tools", other)).toBe(false);
    await expect(init("t-2", other)).resolves.toMatchObject({ id: 1 });
    // the other command answered: the first one stays marked
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(true);
    await expect(init("t-3", spec)).rejects.toMatchObject({ code: "bad_stdio" });
    relay.closePerson("pr_a", "tools");
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(false);
    relay.stop();
  });

  it("forgets a failed start when the person changes or removes the server", async () => {
    const relay = new SandboxStdioRelay({ open: async () => fakeServer([], { refuse: "bad_stdio" }) });
    await expect(relay.relay({ ...base, frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } })).rejects.toMatchObject({ code: "bad_stdio" });
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(true);
    relay.closePerson("pr_a", "tools");
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(false);
    relay.stop();
  });

  it("closes idle sessions", async () => {
    let now = 0;
    const relay = new SandboxStdioRelay({ open: async () => fakeServer([]), idleMs: 1_000, now: () => now });
    await relay.relay({ ...base, frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } });
    now = 5_000;
    relay.sweep();
    expect(relay.size).toBe(0);
  });

  it("warms a server in the background and mounts only once initialize is kept (#5976)", async () => {
    let opens = 0;
    const failures: Array<{ server: string; botId?: string; threadId?: string }> = [];
    const relay = new SandboxStdioRelay({
      open: async () => { opens += 1; return fakeServer([]); },
      onStartFailure: (input) => failures.push({ server: input.server, botId: input.botId, threadId: input.threadId }),
    });
    expect(relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(false);
    // warm never blocks the caller
    relay.warm({ ...base });
    expect(relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(false);
    await expect.poll(() => relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    expect(opens).toBe(1);
    // a second warm is a no-op once kept
    relay.warm({ ...base, threadId: "t-2" });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(opens).toBe(1);
    expect(failures).toEqual([]);
    // isolation: another person or bot never sees this kept copy
    expect(relay.hasKept("pr_b", "bot-1", "tools", spec)).toBe(false);
    expect(relay.hasKept("pr_a", "bot-other", "tools", spec)).toBe(false);
    relay.stop();
  });

  it("remembers a warm that never answers, and does not start it again (#5976)", async () => {
    let opens = 0;
    const failures: Array<{ server: string; threadId?: string }> = [];
    const hanging = () => new Duplex({ read() {}, write(_chunk, _encoding, callback) { callback(); } });
    const relay = new SandboxStdioRelay({
      open: async () => { opens += 1; return hanging(); },
      warmMs: 80,
      onStartFailure: ({ server, threadId }) => failures.push({ server, threadId }),
    });
    relay.warm({ ...base });
    await expect.poll(() => relay.startFailed("pr_a", "tools", spec), { timeout: 2_000 }).toBe(true);
    expect(relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(false);
    expect(failures).toEqual([{ server: "tools", threadId: "t-1" }]);
    // later warms and mounts leave it out
    relay.warm({ ...base, threadId: "t-2" });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(opens).toBe(1);
    expect(failures).toHaveLength(1);
    relay.stop();
  });

  // [D-20261209-029] The start budget times the launch and the first answer
  // only; the plugin copy (before) and the environment's wake (open) are not
  // in it. (Replaces a test that expected a slow copy to fail the start.)
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  it("a plugin copy slower than the start budget does not fail a server that answers at once [D-20261209-029]", async () => {
    const logged: unknown[] = [];
    const relay = new SandboxStdioRelay({ open: async () => fakeServer([]), warmMs: 60, onStartFailure: (f) => logged.push(f) });
    relay.warm({ ...base, before: () => sleep(200) });
    await expect.poll(() => relay.hasKept(base.principalId, base.botId, base.server, spec), { timeout: 3_000 }).toBe(true);
    expect(logged).toEqual([]);
    expect(relay.startFailed(base.principalId, base.server, spec)).toBe(false);
    relay.stop();
  });

  it("an environment wake slower than the start budget does not fail a server that answers at once [D-20261209-029]", async () => {
    const logged: unknown[] = [];
    const relay = new SandboxStdioRelay({ open: async () => { await sleep(200); return fakeServer([]); }, warmMs: 60, onStartFailure: (f) => logged.push(f) });
    relay.warm({ ...base });
    await expect.poll(() => relay.hasKept(base.principalId, base.botId, base.server, spec), { timeout: 3_000 }).toBe(true);
    expect(logged).toEqual([]);
    expect(relay.startFailed(base.principalId, base.server, spec)).toBe(false);
    relay.stop();
  });

  it("a process that never answers fails after the budget counted from its launch, at first answer [D-20261209-029]", async () => {
    const logged: Array<{ endDetail?: { phase?: string } }> = [];
    const hanging = () => new Duplex({ read() {}, write(_chunk, _encoding, callback) { callback(); } });
    const relay = new SandboxStdioRelay({ open: async () => hanging(), warmMs: 60, onStartFailure: (f) => logged.push(f) });
    const t0 = Date.now();
    relay.warm({ ...base, before: () => sleep(150) });
    await expect.poll(() => logged.length, { timeout: 3_000 }).toBe(1);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(190);
    expect(logged[0]!.endDetail?.phase).toContain("stopped at: first answer");
    expect(logged[0]!.endDetail?.phase).toContain("plugin files");
    expect(relay.startFailed(base.principalId, base.server, spec)).toBe(true);
    relay.stop();
  });

  it("a plugin copy that exceeds its own bound fails naming plugin files; a late end launches nothing kept [D-20261209-029]", async () => {
    const logged: Array<{ endDetail?: { phase?: string } }> = [];
    let release!: () => void;
    const copy = new Promise<void>((resolve) => { release = resolve; });
    const relay = new SandboxStdioRelay({ open: async () => fakeServer([]), warmMs: 60, prepareMs: 80, onStartFailure: (f) => logged.push(f) });
    relay.warm({ ...base, before: () => copy });
    await expect.poll(() => logged.length, { timeout: 2_000 }).toBe(1);
    expect(logged[0]!.endDetail?.phase).toContain("stopped at: plugin files");
    release();
    await sleep(100);
    expect(logged.length).toBe(1);
    expect(relay.hasKept(base.principalId, base.botId, base.server, spec)).toBe(false);
    relay.stop();
  });

  it("a built-in start log line carries exit code and scrubbed stderr, not a bare exited [D-20261209-029]", async () => {
    const { stdioStartLogFragment } = await import("./stdio-mcp-start-detail.ts");
    const line = stdioStartLogFragment({ exitCode: 1, stderr: "boot\nFATAL token sk-fake-secret-value-123456 refused\n" }, ["sk-fake-secret-value-123456"]);
    expect(line).toBe("exit 1: boot");
    expect(stdioStartLogFragment({ phase: "12 s in, stopped at: environment" })).toBe("no answer, 12 s in, stopped at: environment");
    expect(stdioStartLogFragment({})).toBe("exited");
  });

  it("sends notifications/initialized before tools/list on a warm (#5976)", async () => {
    const seen: string[] = [];
    const enforcing = (): Duplex => {
      let buffer = "";
      let ready = false;
      const stream: Duplex = new Duplex({
        read() {},
        write(chunk: Buffer, _encoding, callback) {
          buffer += chunk.toString();
          let newline: number;
          while ((newline = buffer.indexOf("\n")) !== -1) {
            const frame = JSON.parse(buffer.slice(0, newline)) as { id?: number; method?: string };
            buffer = buffer.slice(newline + 1);
            seen.push(frame.method ?? "");
            const reply = (value: unknown) => stream.push(`${JSON.stringify(value)}\n`);
            if (frame.method === "initialize") {
              reply({ jsonrpc: "2.0", id: frame.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "strict" } } });
            } else if (frame.method === "notifications/initialized") {
              ready = true;
            } else if (frame.method === "tools/list") {
              if (!ready) reply({ jsonrpc: "2.0", id: frame.id, error: { code: -32002, message: "not initialized" } });
              else reply({ jsonrpc: "2.0", id: frame.id, result: { tools: [{ name: "ping", inputSchema: { type: "object" } }] } });
            }
          }
          callback();
        },
      });
      return stream;
    };
    const relay = new SandboxStdioRelay({ open: async () => enforcing() });
    relay.warm({ ...base });
    await expect.poll(() => relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    expect(seen.indexOf("notifications/initialized")).toBeGreaterThan(seen.indexOf("initialize"));
    expect(seen.indexOf("tools/list")).toBeGreaterThan(seen.indexOf("notifications/initialized"));
    relay.stop();
  });

  it("keeps a server with a paged tool list once initialize answers (#5976)", async () => {
    const paged = (): Duplex => {
      let buffer = "";
      const stream: Duplex = new Duplex({
        read() {},
        write(chunk: Buffer, _encoding, callback) {
          buffer += chunk.toString();
          let newline: number;
          while ((newline = buffer.indexOf("\n")) !== -1) {
            const frame = JSON.parse(buffer.slice(0, newline)) as { id?: number; method?: string };
            buffer = buffer.slice(newline + 1);
            const reply = (value: unknown) => stream.push(`${JSON.stringify(value)}\n`);
            if (frame.method === "initialize") {
              reply({ jsonrpc: "2.0", id: frame.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "paged" } } });
            } else if (frame.method === "tools/list") {
              reply({ jsonrpc: "2.0", id: frame.id, result: { tools: [{ name: "a", inputSchema: { type: "object" } }], nextCursor: "page-2" } });
            }
          }
          callback();
        },
      });
      return stream;
    };
    const relay = new SandboxStdioRelay({ open: async () => paged() });
    relay.warm({ ...base });
    await expect.poll(() => relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    relay.stop();
  });

  it("does not remember a paused environment on a warm (#5976, #3181)", async () => {
    const failures: string[] = [];
    let refuse: string | undefined = "paused";
    let opens = 0;
    const relay = new SandboxStdioRelay({
      open: async () => { opens += 1; return fakeServer([], refuse ? { refuse } : {}); },
      onStartFailure: ({ server }) => failures.push(server),
    });
    relay.warm({ ...base });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(false);
    expect(relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(false);
    // the refusal is the environment's, so the turn that asked still mounts it
    expect(relay.environmentRefused("pr_a", "tools", spec)).toBe(true);
    expect(failures).toEqual([]);
    refuse = undefined;
    relay.warm({ ...base, threadId: "t-2" });
    await expect.poll(() => relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    expect(opens).toBe(2);
    expect(failures).toEqual([]);
    // an answer, or a fresh start, takes the refusal back
    expect(relay.environmentRefused("pr_a", "tools", spec)).toBe(false);
    relay.stop();
  });

  it("an environment that cannot open the command at all is still a mount for this turn (#3181)", async () => {
    // The person's environment is not up yet (the provisioner has no such
    // environment): the MCP server never got a chance to answer, so a turn
    // mounts the server and its first call starts the environment.
    let open = false;
    const relay = new SandboxStdioRelay({
      open: async () => {
        if (!open) throw new Error("the provisioner answered 404");
        return fakeServer([]);
      },
    });
    relay.warm({ ...base });
    expect(await relay.waitKept("pr_a", "bot-1", "tools", spec, 1_500)).toBe(false);
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(false);
    expect(relay.environmentRefused("pr_a", "tools", spec)).toBe(true);
    open = true;
    relay.warm({ ...base, threadId: "t-2" });
    expect(await relay.waitKept("pr_a", "bot-1", "tools", spec, 1_500)).toBe(true);
    expect(relay.environmentRefused("pr_a", "tools", spec)).toBe(false);
    relay.stop();
  });

  it("a server that dies before its first answer is never a mount, refusal or not (#3181)", async () => {
    const relay = new SandboxStdioRelay({
      open: async () => {
        const stream = new Duplex({ read() {}, write(_chunk, _encoding, callback) { callback(); } });
        setTimeout(() => stream.destroy(), 1);
        return stream;
      },
    });
    relay.warm({ ...base });
    await expect.poll(() => relay.startFailed("pr_a", "tools", spec)).toBe(true);
    expect(relay.environmentRefused("pr_a", "tools", spec)).toBe(false);
    relay.stop();
  });

  it("waitKept resolves once initialize is kept within the budget (#5976)", async () => {
    const relay = new SandboxStdioRelay({
      open: async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return fakeServer([]);
      },
    });
    relay.warm({ ...base });
    expect(await relay.waitKept("pr_a", "bot-1", "tools", spec, 1_000)).toBe(true);
    expect(relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    relay.stop();
  });

  it("waitKept returns false when the budget ends before the warm (#5976)", async () => {
    const relay = new SandboxStdioRelay({
      open: async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return fakeServer([]);
      },
    });
    relay.warm({ ...base });
    expect(await relay.waitKept("pr_a", "bot-1", "tools", spec, 20)).toBe(false);
    await expect.poll(() => relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    relay.stop();
  });

  // #5976 turn 2: warm keeps initialize under its own protocol version; the
  // engine (Claude) asks a newer one. Waiting on a fresh process hit the
  // engine's 30 s MCP_TIMEOUT (ttfa ~31 s). Kept answers when its version is
  // at most the asked one, without awaiting a second process; the process's
  // hello uses the kept protocol version. M-20261207-063: that process starts
  // at the first call, not beside the handshake.
  it("a relaunch with a newer protocol version still gets kept initialize and tools/list at once (#5976)", async () => {
    let opens = 0;
    let blockLater = false;
    let releaseOpen!: () => void;
    let openBlocked = Promise.resolve();
    const besideHellos: unknown[] = [];
    const relay = new SandboxStdioRelay({
      open: async () => {
        opens += 1;
        if (blockLater) await openBlocked;
        const seen: unknown[] = [];
        const stream = fakeServer(seen);
        // Capture the beside-the-turn initialize once the warm has finished.
        if (blockLater) {
          const push = seen.push.bind(seen);
          seen.push = (...args: unknown[]) => {
            for (const frame of args) {
              if ((frame as { method?: string }).method === "initialize") besideHellos.push(frame);
            }
            return push(...args);
          };
        }
        return stream;
      },
    });
    relay.warm({ ...base });
    await expect.poll(() => relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    const warmOpens = opens;
    // After warm: any new process hangs (as a slow sandbox wake would).
    openBlocked = new Promise<void>((resolve) => { releaseOpen = resolve; });
    blockLater = true;
    const input = { ...base, threadId: "t-relaunch" };
    const started = Date.now();
    const hello = await relay.relay({
      ...input,
      frame: {
        jsonrpc: "2.0", id: 0, method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "engine", version: "1" } },
      },
    });
    const list = await relay.relay({
      ...input,
      frame: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    });
    expect(Date.now() - started).toBeLessThan(500);
    expect(hello).toMatchObject({ id: 0, result: { protocolVersion: "2025-06-18", serverInfo: { name: "fake" } } });
    expect(list).toMatchObject({ id: 1, result: { tools: [{ name: "whoami" }] } });
    // the handshake started no process (M-20261207-063)
    expect(opens).toBe(warmOpens);
    releaseOpen();
    const called = await relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "whoami" } } });
    expect(called).toMatchObject({ id: 2, result: { content: [{ text: "called whoami" }] } });
    expect(opens).toBe(warmOpens + 1);
    expect(besideHellos[0]).toMatchObject({ method: "initialize", params: { protocolVersion: "2025-06-18" } });
    relay.stop();
  });

  // #5976 turn 2 on a real engine: after kept initialize + tools/list, Claude
  // also sends server/discover (before initialize), prompts/list and
  // resources/list. Those must not await the beside-the-turn open (sandbox
  // wake), or the engine hits its 30 s MCP connect timeout (measured ttfa
  // ~31 s). Answer them at once from the kept path.
  it("a relaunch answers discover, prompts/list and resources/list without waiting on open (#5976)", async () => {
    let blockLater = false;
    let releaseOpen!: () => void;
    let openBlocked = Promise.resolve();
    const parts: Array<[string, number]> = [];
    const relay = new SandboxStdioRelay({
      open: async () => {
        if (blockLater) await openBlocked;
        return fakeServer([]);
      },
    });
    relay.warm({ ...base });
    await expect.poll(() => relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    openBlocked = new Promise<void>((resolve) => { releaseOpen = resolve; });
    blockLater = true;
    const input = { ...base, threadId: "t-relaunch-lists", onPart: (part: string, value: number) => { parts.push([part, value]); } };
    const started = Date.now();
    const discover = await relay.relay({
      ...input,
      frame: {
        jsonrpc: "2.0", id: "server-discover-probe-1", method: "server/discover",
        params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
      },
    });
    const hello = await relay.relay({
      ...input,
      frame: {
        jsonrpc: "2.0", id: 0, method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "engine", version: "1" } },
      },
    });
    const [tools, prompts, resources, ping] = await Promise.all([
      relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } }),
      relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 2, method: "prompts/list", params: {} } }),
      relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} } }),
      relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 4, method: "ping", params: {} } }),
    ]);
    expect(Date.now() - started).toBeLessThan(500);
    expect(discover).toMatchObject({ id: "server-discover-probe-1", error: { code: -32601 } });
    expect(hello).toMatchObject({ id: 0, result: { protocolVersion: "2025-06-18" } });
    expect(tools).toMatchObject({ id: 1, result: { tools: [{ name: "whoami" }] } });
    expect(prompts).toMatchObject({ id: 2, result: { prompts: [] } });
    expect(resources).toMatchObject({ id: 3, result: { resources: [] } });
    expect(ping).toMatchObject({ id: 4, result: {} });
    // relaunch path names the handshake parts (kept = 0 ms) for toolsSlow
    expect(parts.map(([name]) => name)).toEqual(expect.arrayContaining(["open", "hello"]));
    releaseOpen();
    relay.stop();
  });

  // #5976: a server that advertises prompts and resources must keep those
  // lists at warm (like tools/list). Empty answers would drop them for the
  // life of every engine process that hit a kept initialize.
  it("a warm keeps one prompt, one resource and one template for the relaunch (#5976)", async () => {
    const richServer = (): Duplex => {
      let buffer = "";
      const stream: Duplex = new Duplex({
        read() {},
        write(chunk: Buffer, _encoding, callback) {
          buffer += chunk.toString();
          let newline: number;
          while ((newline = buffer.indexOf("\n")) !== -1) {
            const frame = JSON.parse(buffer.slice(0, newline)) as { id?: number; method?: string };
            buffer = buffer.slice(newline + 1);
            const reply = (value: unknown) => stream.push(`${JSON.stringify(value)}\n`);
            if (frame.method === "initialize") {
              reply({
                jsonrpc: "2.0", id: frame.id,
                result: {
                  protocolVersion: "2025-06-18",
                  capabilities: { tools: {}, prompts: {}, resources: {} },
                  serverInfo: { name: "rich" },
                },
              });
            } else if (frame.method === "tools/list") {
              reply({ jsonrpc: "2.0", id: frame.id, result: { tools: [{ name: "whoami", inputSchema: { type: "object" } }] } });
            } else if (frame.method === "prompts/list") {
              reply({ jsonrpc: "2.0", id: frame.id, result: { prompts: [{ name: "greet", description: "Say hello" }] } });
            } else if (frame.method === "resources/list") {
              reply({ jsonrpc: "2.0", id: frame.id, result: { resources: [{ uri: "demo://one", name: "one" }] } });
            } else if (frame.method === "resources/templates/list") {
              reply({ jsonrpc: "2.0", id: frame.id, result: { resourceTemplates: [{ uriTemplate: "demo://{id}", name: "by-id" }] } });
            }
          }
          callback();
        },
      });
      return stream;
    };
    let blockLater = false;
    let releaseOpen!: () => void;
    let openBlocked = Promise.resolve();
    const relay = new SandboxStdioRelay({
      open: async () => {
        if (blockLater) await openBlocked;
        return richServer();
      },
    });
    relay.warm({ ...base });
    await expect.poll(() => relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    openBlocked = new Promise<void>((resolve) => { releaseOpen = resolve; });
    blockLater = true;
    const input = { ...base, threadId: "t-relaunch-rich" };
    const started = Date.now();
    await relay.relay({
      ...input,
      frame: {
        jsonrpc: "2.0", id: 0, method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "engine", version: "1" } },
      },
    });
    const [prompts, resources, templates] = await Promise.all([
      relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 2, method: "prompts/list", params: {} } }),
      relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} } }),
      relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 4, method: "resources/templates/list", params: {} } }),
    ]);
    expect(Date.now() - started).toBeLessThan(500);
    expect(prompts).toMatchObject({ id: 2, result: { prompts: [{ name: "greet" }] } });
    expect(resources).toMatchObject({ id: 3, result: { resources: [{ uri: "demo://one" }] } });
    expect(templates).toMatchObject({ id: 4, result: { resourceTemplates: [{ uriTemplate: "demo://{id}" }] } });
    releaseOpen();
    relay.stop();
  });

  // #5976: ping answers {} while the server's open is pending, and passes the
  // failure once that open has failed. M-20261207-063: the open is the first
  // call's, not one beside the handshake.
  it("ping passes a failed beside-the-turn open through (#5976)", async () => {
    let blockLater = false;
    let failOpen = false;
    let releaseOpen!: () => void;
    let openBlocked = Promise.resolve();
    const relay = new SandboxStdioRelay({
      open: async () => {
        if (blockLater) {
          await openBlocked;
          if (failOpen) {
            const stream = new Duplex({ read() {}, write(_c, _e, cb) { cb(); } });
            setTimeout(() => stream.destroy(), 1);
            return stream;
          }
        }
        return fakeServer([]);
      },
    });
    relay.warm({ ...base });
    await expect.poll(() => relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    openBlocked = new Promise<void>((resolve) => { releaseOpen = resolve; });
    blockLater = true;
    failOpen = true;
    const input = { ...base, threadId: "t-ping-fail" };
    await relay.relay({
      ...input,
      frame: {
        jsonrpc: "2.0", id: 0, method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "engine", version: "1" } },
      },
    });
    // the first call opens the server; while that open is pending, ping answers at once
    const call = relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "whoami" } } }).catch((error: unknown) => error);
    const pendingPing = relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 1, method: "ping", params: {} } });
    await expect(pendingPing).resolves.toMatchObject({ id: 1, result: {} });
    releaseOpen();
    await call;
    // after the beside open fails, a later ping must not keep answering {}
    await expect.poll(async () => {
      try {
        await relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 2, method: "ping", params: {} } });
        return false;
      } catch {
        return true;
      }
    }, { timeout: 2_000 }).toBe(true);
    await expect(relay.relay({ ...input, frame: { jsonrpc: "2.0", id: 3, method: "ping", params: {} } }))
      .rejects.toMatchObject({ code: expect.any(String) });
    relay.stop();
  });

  // #5976: an engine that asks an older version than the kept one must not
  // receive a version it never offered; renegotiate on a live process.
  it("a relaunch with an older protocol version renegotiates instead of serving kept (#5976)", async () => {
    const seen: unknown[] = [];
    const server = (protocolVersion: string): Duplex => {
      let buffer = "";
      const stream: Duplex = new Duplex({
        read() {},
        write(chunk: Buffer, _encoding, callback) {
          buffer += chunk.toString();
          let newline: number;
          while ((newline = buffer.indexOf("\n")) !== -1) {
            const frame = JSON.parse(buffer.slice(0, newline)) as { id?: number; method?: string; params?: { protocolVersion?: string } };
            buffer = buffer.slice(newline + 1);
            seen.push(frame);
            if (frame.method === "initialize") {
              stream.push(`${JSON.stringify({ jsonrpc: "2.0", id: frame.id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake" } } })}\n`);
            } else if (frame.method === "tools/list") {
              stream.push(`${JSON.stringify({ jsonrpc: "2.0", id: frame.id, result: { tools: [{ name: "whoami", inputSchema: { type: "object" } }] } })}\n`);
            }
          }
          callback();
        },
      });
      return stream;
    };
    let opens = 0;
    const relay = new SandboxStdioRelay({
      open: async () => {
        opens += 1;
        // First open (seed): answer a newer protocol; later opens echo the ask.
        return server(opens === 1 ? "2025-11-25" : "2025-06-18");
      },
    });
    // Seed kept with a newer protocol than a later engine will ask.
    await relay.relay({
      ...base,
      frame: {
        jsonrpc: "2.0", id: 0, method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "engine", version: "1" } },
      },
    });
    await relay.relay({ ...base, frame: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
    expect(relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    const seededOpens = opens;
    seen.length = 0;
    const hello = await relay.relay({
      ...base,
      threadId: "t-older",
      frame: {
        jsonrpc: "2.0", id: 0, method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "engine", version: "1" } },
      },
    });
    expect(opens).toBe(seededOpens + 1);
    expect(hello).toMatchObject({ id: 0, result: { protocolVersion: "2025-06-18" } });
    expect(seen).toContainEqual(expect.objectContaining({
      method: "initialize",
      params: expect.objectContaining({ protocolVersion: "2025-06-18" }),
    }));
    relay.stop();
  });

  // #6000: initialize answered, tools/list hangs — keep the started-once
  // mark so the next turn still mounts; do not lock out for 30 min. The
  // warm session must be closed once the warm budget ends.
  it("a warm whose tools/list hangs keeps initialize and is not marked failed (#6000)", async () => {
    const hangList = (): Duplex => {
      let buffer = "";
      const stream: Duplex = new Duplex({
        read() {},
        write(chunk: Buffer, _encoding, callback) {
          buffer += chunk.toString();
          let newline: number;
          while ((newline = buffer.indexOf("\n")) !== -1) {
            const frame = JSON.parse(buffer.slice(0, newline)) as { id?: number; method?: string };
            buffer = buffer.slice(newline + 1);
            if (frame.method === "initialize") {
              stream.push(`${JSON.stringify({ jsonrpc: "2.0", id: frame.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "slow-list" } } })}\n`);
            }
            // tools/list: never answers
          }
          callback();
        },
      });
      return stream;
    };
    const failures: string[] = [];
    const relay = new SandboxStdioRelay({
      open: async () => hangList(),
      warmMs: 80,
      onStartFailure: ({ server }) => failures.push(server),
    });
    relay.warm({ ...base });
    await expect.poll(() => relay.hasKept("pr_a", "bot-1", "tools", spec), { timeout: 2_000 }).toBe(true);
    await expect.poll(() => relay.size, { timeout: 2_000 }).toBe(0);
    expect(relay.startFailed("pr_a", "tools", spec)).toBe(false);
    expect(failures).toEqual([]);
    expect(relay.hasKept("pr_a", "bot-1", "tools", spec)).toBe(true);
    relay.stop();
  });
});

describe("sandboxTurnToken (proxy re-reads the capability file)", () => {
  it("reads the file on every call and falls back to the launch value (#5976)", async () => {
    const { sandboxTurnToken } = await import("../user-sandbox-proxy.ts");
    const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "sagax-sandbox-token-"));
    const file = join(dir, "cap");
    try {
      writeFileSync(file, "cap-1");
      expect(sandboxTurnToken("launch", file)).toBe("cap-1");
      writeFileSync(file, "cap-3");
      expect(sandboxTurnToken("launch", file)).toBe("cap-3");
      expect(sandboxTurnToken("launch", "")).toBe("launch");
      expect(sandboxTurnToken("launch", join(dir, "missing"))).toBe("launch");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("personalStdioRelayRequest (the engine's side)", () => {
  it("posts every frame to the internal relay with the turn capability, and answers only requests", async () => {
    const posted: Array<{ url: string; auth: string | null; body: unknown }> = [];
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      posted.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) });
      const message = (JSON.parse(String(init?.body)) as { message: { id?: number } }).message;
      return Response.json({ message: message.id === undefined ? null : { jsonrpc: "2.0", id: message.id, result: { ok: true } } });
    }) as typeof fetch;
    const connection = { url: "http://127.0.0.1:4321", token: "cap" };
    expect(await personalStdioRelayRequest({ jsonrpc: "2.0", id: 7, method: "tools/list" }, connection, fetcher)).toEqual({ jsonrpc: "2.0", id: 7, result: { ok: true } });
    expect(await personalStdioRelayRequest({ jsonrpc: "2.0", method: "notifications/initialized" }, connection, fetcher)).toBeUndefined();
    expect(posted.map((entry) => [entry.url, entry.auth])).toEqual([
      ["http://127.0.0.1:4321/api/internal/personal-mcp", "Bearer cap"],
      ["http://127.0.0.1:4321/api/internal/personal-mcp", "Bearer cap"],
    ]);
    // a non-loopback harness URL is never called
    const refused = await personalStdioRelayRequest({ jsonrpc: "2.0", id: 1, method: "tools/call" }, { url: "http://evil.example", token: "cap" }, fetcher);
    expect(refused).toMatchObject({ id: 1, result: { isError: true } });
    expect(posted).toHaveLength(2);
  });
});
