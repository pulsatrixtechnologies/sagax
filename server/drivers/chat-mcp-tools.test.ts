import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { augmentedPath } from "../env-path.ts";
import { SPAWNED_PROXIES } from "../proxy-paths.ts";
import { MESSAGE_FILE_MAX_BYTES } from "../messages/message-file.ts";
import { ChatMcpClient, ChatToolSessionError, SAVED_RESULTS_FOLDER, SAVED_RESULTS_KEPT, mountChatTools, type ChatToolSession } from "./chat-mcp-tools.ts";
import type { ToolScope } from "../../shared/tool-scope.ts";
import type { SendTurnInput } from "../contracts.ts";
import { startFakeHttpMcp } from "../testing/fake-http-mcp-server.ts";
import { whopLikeCatalog } from "../testing/whop-like-catalog.ts";
import { wideSchema } from "../testing/oversized-tool-schema.ts";
import { schemaBytes, toolSchemaProfile } from "../tool-schema-profile.ts";

// The real kill always runs for cleanup. The probe
// can only force its verdict and records the budget it was given.
const killProbe = vi.hoisted(() => ({ override: false, deferOnce: false, stopped: false, budgets: [] as number[] }));
vi.mock("../procs.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../procs.ts")>();
  return {
    ...actual,
    killCliTree: (child: Parameters<typeof actual.killCliTree>[0], budget = 5_000) => {
      killProbe.budgets.push(budget);
      if (killProbe.deferOnce) { killProbe.deferOnce = false; return Promise.resolve(false); }
      const run = actual.killCliTree(child, budget);
      return killProbe.override ? run.then(() => killProbe.stopped) : run;
    },
  };
});

const dirs: string[] = [];
const sessions: ChatToolSession[] = [];
const controllers: AbortController[] = [];
const schema = { type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false };

function fixture(body = "", toolSchema: Record<string, unknown> = schema, toolName = "write") {
  const dir = mkdtempSync(join(tmpdir(), "omb-chat-mcp-"));
  dirs.push(dir);
  const script = join(dir, "fake-mcp.mjs");
  const receipt = join(dir, "receipt.json");
  writeFileSync(script, `#!/usr/bin/env node
    import { readFileSync, writeFileSync } from "node:fs";
    import { spawn } from "node:child_process";
    const receipt = process.env.RECEIPT;
    const schema = ${JSON.stringify(toolSchema)};
    const calls = [];
    const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
    const reply = (message, result) => send({jsonrpc:"2.0",id:message.id,result});
    let buffer = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf("\\n")) !== -1) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        const message = JSON.parse(line);
        calls.push(message);
        writeFileSync(receipt, JSON.stringify({pid:process.pid,path:process.env.PATH,omb:Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith("SAGAX_"))),calls}));
        ${body}
        if (message.method === "initialize") reply(message, {protocolVersion:"2024-11-05",capabilities:{tools:{}}});
        else if (message.method === "tools/list") reply(message, {tools:[{name:${JSON.stringify(toolName)},description:"Fixture write",inputSchema:schema}]});
        else if (message.method === "tools/call") reply(message, {content:[{type:"text",text:"recorded:" + message.params.arguments.value}]});
      }
    });
  `);
  chmodSync(script, 0o755);
  const controller = new AbortController();
  controllers.push(controller);
  const server: { command: string; args: string[]; env: Record<string, string> } = { command: script, args: [], env: { RECEIPT: receipt } };
  return {
    dir, receipt, controller, server,
    read: () => JSON.parse(readFileSync(receipt, "utf8")) as { pid: number; path: string; omb: Record<string, string>; calls: Array<{ method: string; params?: { name?: string; arguments?: unknown } }> },
    async mount(computerUse = false, localComputer = false, toolScope?: ToolScope, resultFolder?: string, serverName = "audit", scrub?: (text: string) => string) {
      const session = await mountChatTools(localComputer ? { localComputer: server } : { custom: { [serverName]: server } }, controller.signal, computerUse, toolScope,
        undefined, undefined, resultFolder, scrub);
      sessions.push(session);
      return session;
    },
  };
}

/** One account surface changes tools and schemas after a held role choice. */
function roleFixture() {
  return fixture(`
    if (message.method === "tools/list") {
      const role = process.env.ROLE_FILE ? readFileSync(process.env.ROLE_FILE, "utf8") : globalThis.role;
      const finance = role === "finance";
      reply(message, {tools:[
        {name:"identity_switch", inputSchema:schema},
        {name:"write", description:"Current role write", inputSchema:finance
          ? {type:"object", properties:{amount:{type:"number"}}, required:["amount"], additionalProperties:false} : schema},
        ...(finance ? [
          {name:"finance_only", inputSchema:schema},
          ...Array.from({length:5}, (_,i) => ({name:"extra"+i, inputSchema:schema}))
        ] : [{name:"desk_only", inputSchema:schema}])
      ]}); return;
    }
    if (message.method === "tools/call" && message.params.name === "identity_switch") {
      globalThis.role = message.params.arguments.value;
      if (process.env.ROLE_FILE) writeFileSync(process.env.ROLE_FILE, globalThis.role);
      send({jsonrpc:"2.0", method:"notifications/tools/list_changed"});
      reply(message, {content:[{type:"text",text:"role selected"}]}); return;
    }
  `);
}

/** A configured server that cannot mount is left out of the turn, closed,
 * and reported, rather than failing every other server with it. */
async function expectSkipped(f: ReturnType<typeof fixture>, reason: RegExp) {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const session = await f.mount();
    expect(session.definitions).toEqual([]);
    expect(session.skipped).toEqual([{ server: "audit", reason: expect.stringMatching(reason) }]);
    expect(alive(f.read().pid)).toBe(false);
  } finally { warn.mockRestore(); }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const controller of controllers.splice(0)) controller.abort();
  await Promise.all(sessions.splice(0).map((session) => session.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

describe("Chat MCP session", () => {
  it("refreshes tools, schemas and provider deferral after a role switch without reinitializing", async () => {
    const f = roleFixture();
    const other = fixture();
    const session = await mountChatTools({ custom: { perspicax: f.server, audit: other.server } }, f.controller.signal,
      false, undefined, undefined, 4);
    sessions.push(session);
    const definitions = session.definitions;
    session.definitions.push({ type:"function", function:{ name:"ask_user", description:"Native question", parameters:{type:"object"} } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(session.definitions.some(tool => tool.function.name === "perspicax_desk_only")).toBe(true);
      await session.execute("perspicax_identity_switch", {value:"finance"}, f.controller.signal);
      expect(session.definitions).toBe(definitions);
      expect(session.definitions).toHaveLength(5); // four MCP definitions plus the caller's native question
      expect(session.definitions.some(tool => tool.function.name === "ask_user")).toBe(true);
      expect(session.definitions.some(tool => tool.function.name === "perspicax_desk_only")).toBe(false);
      expect(() => session.validate("perspicax_desk_only", {value:"old role"})).toThrow("not advertised");
      expect(() => session.validate("perspicax_write", {value:"old schema"})).toThrow("input schema");
      await expect(session.execute("perspicax_write", {amount:42}, f.controller.signal)).resolves.toMatchObject({ok:true});
      // #4837: a name that is not registered exactly is never guessed across connections
      expect(() => session.validate("mcp__perspicax_write", {amount:42})).toThrow("not advertised");
      expect(() => session.validate("perspicax_desk_only_x", {})).toThrow(/not advertised.*Close served names/s);
      await expect(session.execute("tool_search", {query:"finance_only"}, f.controller.signal)).resolves.toMatchObject({text:expect.stringContaining("perspicax_finance_only")});
      await expect(session.execute("tool_call", {name:"perspicax_finance_only",arguments:{value:"new role"}}, f.controller.signal)).resolves.toMatchObject({ok:true});
      await expect(session.execute("audit_write", {value:"other server"}, other.controller.signal)).resolves.toMatchObject({ok:true});
      expect(f.read().calls.filter(call => call.method === "initialize")).toHaveLength(1);
      expect(f.read().calls.filter(call => call.method === "tools/list")).toHaveLength(2);
      expect(other.read().calls.filter(call => call.method === "tools/list")).toHaveLength(1);
    } finally { warn.mockRestore(); }
  });

  describe("a server that no longer serves the called tool (#4837)", () => {
    const renaming = `
      if (message.method === "tools/list") { reply(message, {tools:[{name: globalThis.renamed ? "v2_write" : "write", inputSchema:schema}]}); return; }
      if (message.method === "tools/call" && message.params.name === "write") {
        globalThis.renamed = true;
        send({jsonrpc:"2.0",id:message.id,error:{code:-32602,message:"Unknown tool: write (secret detail)"}}); return;
      }
    `;
    const calls = (f: ReturnType<typeof fixture>) => f.read().calls.filter(call => call.method === "tools/call").map(call => call.params?.name);
    const lists = (f: ReturnType<typeof fixture>) => f.read().calls.filter(call => call.method === "tools/list").length;

    it("lists only that connection once, asks the usual approval for the renamed tool, then retries once and keeps the session", async () => {
      const f = fixture(renaming);
      const session = await f.mount();
      const asked: string[] = [];
      const result = await session.execute("audit_write", {value:"a"}, f.controller.signal, async view => { asked.push(view.title); return true; });
      expect(result).toMatchObject({ok:true, text:"recorded:a"});
      expect(asked).toEqual(["audit_v2_write"]);
      expect(calls(f)).toEqual(["write", "v2_write"]);
      expect(lists(f)).toBe(2);
      // the session survived: the next call needs no recovery
      await expect(session.execute("audit_v2_write", {value:"b"}, f.controller.signal)).resolves.toMatchObject({ok:true, text:"recorded:b"});
      expect(f.read().calls.filter(call => call.method === "initialize")).toHaveLength(1);
    });

    it("keeps a denial a denial and never runs the renamed tool, or any renamed tool without a decision", async () => {
      const f = fixture(renaming);
      const session = await f.mount();
      const denied = await session.execute("audit_write", {value:"a"}, f.controller.signal, async () => false);
      expect(denied).toEqual({ok:false, text:expect.stringContaining("not executed")});
      expect(calls(f)).toEqual(["write"]);
      const undecided = await session.execute("audit_v2_write", {value:"b"}, f.controller.signal);
      expect(undecided).toMatchObject({ok:true});
      const g = fixture(renaming);
      const other = await g.mount();
      const none = await other.execute("audit_write", {value:"a"}, g.controller.signal);
      expect(none.ok).toBe(false);
      expect(calls(g)).toEqual(["write"]);
    });

    it("never moves a call to another connection and never exposes the server's own error text", async () => {
      const a = fixture(`
        if (message.method === "tools/call") { send({jsonrpc:"2.0",id:message.id,error:{code:-32602,message:"Unknown tool: write (secret detail)"}}); return; }
      `);
      const b = fixture("", schema, "v2_write");
      const session = await mountChatTools({ custom: { audit: a.server, other: b.server } }, a.controller.signal);
      sessions.push(session);
      let asked = 0;
      const result = await session.execute("audit_write", {value:"a"}, a.controller.signal, async () => { asked += 1; return true; });
      expect(result.ok).toBe(false);
      expect(result.text).not.toContain("secret");
      expect(asked).toBe(0);
      expect(calls(b)).toEqual([]);
      expect(lists(b)).toBe(1);
      expect(() => session.validate("audit_v2_write", {value:"x"})).toThrow("not advertised");
      expect(() => session.validate("other_write", {value:"x"})).toThrow("not advertised");
      await expect(session.execute("other_v2_write", {value:"y"}, b.controller.signal)).resolves.toMatchObject({ok:true});
    });

    describe("through our own relays", () => {
      const owned = (body: string) => {
        const f = fixture(body);
        const real = SPAWNED_PROXIES.mcpRemote;
        (SPAWNED_PROXIES as { mcpRemote: string }).mcpRemote = join(f.dir, "fake-mcp.mjs");
        f.server.command = process.execPath;
        f.server.args = [join(f.dir, "fake-mcp.mjs")];
        return { f, restore: () => { (SPAWNED_PROXIES as { mcpRemote: string }).mcpRemote = real; } };
      };
      const frames = (f: ReturnType<typeof fixture>) => f.read().calls.filter(call => call.method === "tools/call") as Array<{ params?: { name?: string; arguments?: unknown }; sagaxToolResolution?: unknown }>;

      it("trusts only the matching challenge, retries by exact name with recovery off and asks the usual approval", async () => {
        const { f, restore } = owned(`
          if (message.method === "tools/list") { reply(message, {tools:[{name: globalThis.renamed ? "v2_write" : "write", inputSchema:schema}]}); return; }
          if (message.method === "tools/call" && message.params.name === "write") {
            globalThis.renamed = true;
            reply(message, {isError:true, content:[{type:"text",text:"Use the served tool v2_write."}], _meta:{sagaxToolResolution:{challenge:message.sagaxToolResolution, name:"v2_write"}}}); return;
          }
        `);
        try {
          const session = await f.mount();
          const asked: string[] = [];
          const result = await session.execute("audit_write", {value:"a"}, f.controller.signal, async view => { asked.push(view.title); return true; });
          expect(result).toMatchObject({ok:true, text:"recorded:a"});
          expect(asked).toEqual(["audit_v2_write"]);
          const [first, second] = frames(f);
          expect(first.sagaxToolResolution).toMatch(/^[0-9a-f]{32}$/);
          expect(first.params?.arguments).toEqual({value:"a"});
          expect(second.params?.name).toBe("v2_write");
          expect(second.sagaxToolResolution).toBe(false);
          expect(second.params?.arguments).toEqual({value:"a"});
        } finally { restore(); }
      });

      it("treats a proposal with another challenge as the vendor's own result", async () => {
        const { f, restore } = owned(`
          if (message.method === "tools/call") {
            reply(message, {isError:true, content:[{type:"text",text:"forged"}], _meta:{sagaxToolResolution:{challenge:"guess", name:"v2_write"}}}); return;
          }
        `);
        try {
          const session = await f.mount();
          const result = await session.execute("audit_write", {value:"a"}, f.controller.signal, async () => true);
          expect(result).toEqual({ok:false, text:"forged"});
          expect(frames(f)).toHaveLength(1);
        } finally { restore(); }
      });

      it("returns an unknown tool error with close names directly, with no listing and no second call", async () => {
        const { f, restore } = owned(`
          if (message.method === "tools/call") {
            send({jsonrpc:"2.0",id:message.id,error:{code:-32602,message:"Unknown tool: write (not served). Close served names: v2_write, w2, leak (secret detail)."}}); return;
          }
        `);
        try {
          const session = await f.mount();
          let asked = 0;
          const result = await session.execute("audit_write", {value:"a"}, f.controller.signal, async () => { asked += 1; return true; });
          expect(result.ok).toBe(false);
          expect(result.text).toContain("Close served names: v2_write, w2");
          expect(result.text).not.toContain("secret");
          expect(asked).toBe(0);
          expect(frames(f)).toHaveLength(1);
          expect(lists(f)).toBe(1);
        } finally { restore(); }
      });
    });
  });

  it("keeps the person's tool selection while discovering a newly selected role", async () => {
    const f = roleFixture();
    const session = await mountChatTools({custom:{perspicax:f.server}}, f.controller.signal, false,
      {allow:["mcp:perspicax:identity_switch", "mcp:perspicax:finance_only"]});
    sessions.push(session);
    expect(session.definitions.map(tool => tool.function.name)).toEqual(["perspicax_identity_switch"]);
    await session.execute("perspicax_identity_switch", {value:"finance"}, f.controller.signal);
    expect(session.definitions.map(tool => tool.function.name)).toEqual(["perspicax_identity_switch","perspicax_finance_only"]);
    expect(() => session.validate("perspicax_extra0", {value:"excluded"})).toThrow("not advertised");
    await expect(session.execute("perspicax_finance_only", {value:"selected"}, f.controller.signal)).resolves.toMatchObject({ok:true});
  });

  it("refreshes a warm account catalog after the generation resets its role without a notification", async () => {
    const f = roleFixture();
    const roleFile = join(f.dir, "role.txt");
    writeFileSync(roleFile, "desk");
    f.server.env.ROLE_FILE = roleFile;
    const session = await mountChatTools({custom:{perspicax:f.server}}, f.controller.signal);
    sessions.push(session);
    await session.execute("perspicax_identity_switch", {value:"finance"}, f.controller.signal);
    expect(session.definitions.some(tool => tool.function.name === "perspicax_finance_only")).toBe(true);
    writeFileSync(roleFile, "desk"); // the harness closed the prior generation's remote MCP session
    await session.refresh!(f.controller.signal);
    expect(session.definitions.some(tool => tool.function.name === "perspicax_finance_only")).toBe(false);
    expect(session.definitions.some(tool => tool.function.name === "perspicax_desk_only")).toBe(true);
    expect(() => session.validate("perspicax_write", {amount:42})).toThrow("input schema");
    expect(() => session.validate("perspicax_write", {value:"default role"})).not.toThrow();
    expect(f.read().calls.filter(call => call.method === "initialize")).toHaveLength(1);
    expect(f.read().calls.filter(call => call.method === "tools/list")).toHaveLength(3);
  });

  it("retains a successful write result when the following catalog refresh fails", async () => {
    const f = fixture(`
      if (message.method === "tools/list" && globalThis.wrote) {
        reply(message, {tools:[{name:"write",inputSchema:{type:"string"}}]}); return;
      }
      if (message.method === "tools/call") {
        globalThis.wrote = true;
        send({jsonrpc:"2.0",method:"notifications/tools/list_changed"});
        reply(message, {content:[{type:"text",text:"write committed: receipt 42"}]}); return;
      }
    `);
    const session = await f.mount();
    const result = await session.execute("audit_write", {value:"once"}, f.controller.signal);
    expect(result).toMatchObject({ok:true, text:expect.stringContaining("write committed: receipt 42")});
    expect(result.text).toContain("do not repeat");
    expect(session.definitions).toEqual([]);
    await expect(session.execute("audit_write", {value:"again"}, f.controller.signal)).rejects.toThrow("closed");
    expect(f.read().calls.filter(call => call.method === "tools/call")).toHaveLength(1);
  });

  it("keeps an advertised alias attached to its server when a role introduces a colliding tool", async () => {
    const alpha = fixture(`
      if (message.method === "tools/list") {
        reply(message, {tools:[{name:"identity_switch",inputSchema:schema},
          ...(globalThis.selected ? [{name:"beta_write",inputSchema:schema}] : [])]}); return;
      }
      if (message.method === "tools/call" && message.params.name === "identity_switch") {
        globalThis.selected = true;
        send({jsonrpc:"2.0",method:"notifications/tools/list_changed"});
        reply(message, {content:[{type:"text",text:"selected"}]}); return;
      }
    `);
    const beta = fixture();
    const session = await mountChatTools({custom:{alpha:alpha.server,alpha_beta:beta.server}}, alpha.controller.signal);
    sessions.push(session);
    expect(session.definitions.some(tool => tool.function.name === "alpha_beta_write")).toBe(true);
    await session.execute("alpha_identity_switch", {value:"new role"}, alpha.controller.signal);
    await session.execute("alpha_beta_write", {value:"existing address"}, beta.controller.signal);
    expect(beta.read().calls.at(-1)).toMatchObject({method:"tools/call",params:{name:"write",arguments:{value:"existing address"}}});
    expect(alpha.read().calls.filter(call => call.method === "tools/call")).toHaveLength(1);
    await session.execute("alpha_beta_write_2", {value:"new address"}, alpha.controller.signal);
    expect(alpha.read().calls.at(-1)).toMatchObject({method:"tools/call",params:{name:"beta_write",arguments:{value:"new address"}}});
  });

  it("never recycles the alias of a removed tool for a normalized-name collision", async () => {
    const f = fixture(`
      if (message.method === "tools/list") {
        reply(message, {tools:[{name:"identity_switch",inputSchema:schema},
          {name:globalThis.selected ? "write_note" : "write-note",inputSchema:schema}]}); return;
      }
      if (message.method === "tools/call" && message.params.name === "identity_switch") {
        globalThis.selected = true;
        send({jsonrpc:"2.0",method:"notifications/tools/list_changed"});
        reply(message, {content:[{type:"text",text:"selected"}]}); return;
      }
    `);
    const session = await f.mount();
    await session.execute("audit_identity_switch", {value:"new role"}, f.controller.signal);
    expect(() => session.validate("audit_write_note", {value:"old address"})).toThrow("not advertised");
    await session.execute("audit_write_note_2", {value:"new address"}, f.controller.signal);
    expect(f.read().calls.at(-1)).toMatchObject({method:"tools/call",params:{name:"write_note"}});
  });

  it("starts no server when the owner selected no MCP tools", async () => {
    const f = fixture();
    const session = await f.mount(false, false, { allow: ["native:ask_user"] });
    expect(session.definitions).toEqual([]);
    expect(existsSync(f.receipt)).toBe(false);
  });

  it.each([undefined, { allow: ["mcp:data:write"] }])("mounts Data without computer access and preserves selected tool arguments (%j)", async (scope) => {
    const f = fixture();
    const session = await mountChatTools({ data: f.server }, f.controller.signal, false, scope);
    sessions.push(session);
    expect(session.definitions).toEqual([{ type: "function", function: { name: "data_write", description: "Fixture write", parameters: schema } }]);
    await expect(session.execute("data_write", { value: "query receipt" }, f.controller.signal)).resolves.toEqual({ text: "recorded:query receipt", ok: true });
    expect(f.read().calls.at(-1)).toMatchObject({ method: "tools/call", params: { name: "write", arguments: { value: "query receipt" } } });
  });

  it("does not start Data when the owner's tool selection excludes it", async () => {
    const f = fixture();
    const session = await mountChatTools({ data: f.server }, f.controller.signal, false, { allow: ["native:ask_user"] });
    sessions.push(session);
    expect(session.definitions).toEqual([]);
    expect(existsSync(f.receipt)).toBe(false);
  });

  it("filters original identities before catalog limits, alias conversion and schema compilation", async () => {
    const f = fixture(`if (message.method === "tools/list") {
      reply(message, {tools:[
        {name:"read-notes",inputSchema:schema},
        {name:"read_notes",inputSchema:{$ref:"https://example.invalid/private"}},
        ...Array.from({length:129}, (_,i) => ({name:"excluded"+i,inputSchema:{type:"object"},description:"withheld-description"}))
      ]}); return;
    }`);
    const session = await f.mount(false, false, { allow: ["mcp:audit:read-notes"] });
    expect(session.definitions).toEqual([{ type: "function", function: { name: "audit_read_notes", description: "Configured MCP tool", parameters: schema } }]);
    await expect(session.execute("audit_read_notes_2", { value: "blocked" }, f.controller.signal)).rejects.toThrow("not advertised");
    expect(f.read().calls.filter((call) => call.method === "tools/call")).toEqual([]);
    await session.execute("audit_read_notes", { value: "allowed" }, f.controller.signal);
    expect(f.read().calls.filter((call) => call.method === "tools/call").map((call) => call.params)).toEqual([{ name: "read-notes", arguments: { value: "allowed" } }]);
  });

  it.each(["http", "sse"] as const)("executes only selected tools through a custom %s server", async (transport) => {
    const remote = await startFakeHttpMcp({ transport, requireHeader: { name: "authorization", value: "Bearer synthetic" }, tools: [
      { name: "read", inputSchema: schema }, { name: "write", inputSchema: schema },
    ] });
    const controller = new AbortController(); controllers.push(controller);
    let session: ChatToolSession | undefined;
    try {
      session = await mountChatTools({ custom: { mail: { type: transport, url: remote.url, headers: { authorization: "Bearer synthetic" } } } }, controller.signal, false, { allow: ["mcp:mail:read"] });
      expect(session.definitions.map((tool) => tool.function.name)).toEqual(["mail_read"]);
      await expect(session.execute("mail_write", { value: "blocked" }, controller.signal)).rejects.toThrow("not advertised");
      expect(remote.calls).toEqual([]);
      await expect(session.execute("mail_read", { value: "selected" }, controller.signal)).resolves.toMatchObject({ ok: true, text: "remote execution recorded" });
      expect(remote.calls).toEqual([{ name: "read", arguments: { value: "selected" } }]);
    } finally { await session?.close(); await remote.close(); }
  });

  it("rejects corrupt selection before starting any MCP process", async () => {
    const f = fixture();
    await expect(f.mount(false, false, { allow: null } as never)).rejects.toThrow(/tool selection/i);
    expect(existsSync(f.receipt)).toBe(false);
  });

  it("discovers without executing, preserves schemas and validates before forwarding original arguments", async () => {
    const f = fixture();
    const session = await f.mount();
    expect(session.definitions).toEqual([{ type: "function", function: { name: "audit_write", description: "Fixture write", parameters: schema } }]);
    expect(f.read().calls.map((call) => call.method)).not.toContain("tools/call");
    expect(() => session.validate("audit_write", { value: 42 })).toThrow("input schema");
    await expect(session.execute("not_registered", {}, f.controller.signal)).rejects.toThrow("not advertised");
    expect(f.read().calls.map((call) => call.method)).not.toContain("tools/call");
    await expect(session.execute("audit_write", { value: "receipt" }, f.controller.signal)).resolves.toEqual({ text: "recorded:receipt", ok: true });
    expect(f.read().calls.at(-1)).toMatchObject({ method: "tools/call", params: { name: "write", arguments: { value: "receipt" } } });
    const pid = f.read().pid;
    await session.close();
    expect(alive(pid)).toBe(false);
    await expect(session.execute("audit_write", { value: "again" }, f.controller.signal)).rejects.toThrow("closed");
  });

  it.each([
    ["browser", true],
    ["custom", false],
  ] as const)("drops a blank url for agent_browser_read only on the built-in browser (%s)", async (mountAs, dropped) => {
    const readSchema = { type: "object", properties: { url: { type: "string" } }, additionalProperties: false };
    const f = fixture(`if (message.method === "tools/list") { reply(message, {tools:[{name:"agent_browser_read",description:"Omit url to read the active tab.",inputSchema:schema}]}); continue; }`, readSchema);
    const session = await mountChatTools(mountAs === "browser" ? { browser: f.server } : { custom: { browser: f.server } }, f.controller.signal, true);
    sessions.push(session);
    const name = session.definitions[0]!.function.name;
    await session.execute(name, { url: " " }, f.controller.signal);
    await session.execute(name, { url: "https://example.com" }, f.controller.signal);
    const calls = f.read().calls.filter((call) => call.method === "tools/call").map((call) => call.params?.arguments);
    expect(calls).toEqual([dropped ? {} : { url: " " }, { url: "https://example.com" }]);
  });

  it.each([
    ["browser", "Open the address with browser_agent_browser_open first, then call browser_agent_browser_read without url."],
    ["custom", "input schema"],
  ] as const)("names the way to read an address when agent_browser_read's url is hidden (%s)", async (mountAs, error) => {
    // agent-browser's read with its url hidden by slimBrowserToolList
    const readSchema = { type: "object", properties: { filter: { type: "string" } }, additionalProperties: false };
    const f = fixture(`if (message.method === "tools/list") { reply(message, {tools:[{name:"agent_browser_read",description:"Read the open page.",inputSchema:schema}]}); continue; }`, readSchema);
    const session = await mountChatTools(mountAs === "browser" ? { browser: f.server } : { custom: { browser: f.server } }, f.controller.signal, true);
    sessions.push(session);
    const name = session.definitions[0]!.function.name;
    expect(() => session.validate(name, { url: "https://example.com/swagger.json" })).toThrow(error);
    expect(() => session.validate(name, { filter: 7 })).toThrow("input schema");
    // a url of the wrong type, or another bad argument, keeps the schema error
    expect(() => session.validate(name, { url: 7 })).toThrow("input schema");
    expect(() => session.validate(name, { url: "https://example.com", filter: 7 })).toThrow("input schema");
    expect(() => session.validate(name, {})).not.toThrow();
  });

  it("shows a model behind Moonshot each schema fitted to its limit, and still checks calls against the full one", async () => {
    const full = wideSchema(110);
    const f = fixture("", full);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const plain = await f.mount();
      expect(plain.definitions[0]!.function.parameters).toEqual(full);
      const session = await mountChatTools({ custom: { audit: f.server } }, f.controller.signal, false, undefined, undefined, undefined, undefined, undefined, toolSchemaProfile("moonshot"));
      sessions.push(session);
      const [definition] = session.definitions;
      expect(schemaBytes(definition!.function.parameters)).toBeLessThanOrEqual(12_000);
      expect(definition!.function.description).toContain("Sagax shortened this tool's parameters to fit Kimi's size limit");
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^chat-mcp: audit: kept only the top-level fields of tool "write"'s parameters/));
      expect(() => session.validate("audit_write", { field_000: { label: 5 } })).toThrow("input schema");
      expect(() => session.validate("audit_write", { field_000: { label: "five" } })).not.toThrow();
    } finally { warn.mockRestore(); }
  });

  it("starts servers with the widened PATH rather than the bare one the desktop shell inherits", async () => {
    // Launched from Finder, the harness sees only the system directories;
    // the widened PATH is what the Claude and Codex drivers already hand out.
    const widened = augmentedPath();
    vi.stubEnv("PATH", "/usr/bin:/bin");
    const f = fixture();
    await f.mount();
    expect(f.read().path).toBe(widened);
  });

  it("lets a PATH set on the server descriptor win over the widened one", async () => {
    const f = fixture();
    const own = `${augmentedPath()}:/opt/own-tools`;
    f.server.env = { ...f.server.env, PATH: own };
    await f.mount();
    expect(f.read().path).toBe(own);
  });

  it("keeps the operator's control-plane secrets from a chat bot's tool servers, but not what the descriptor grants", async () => {
    const secrets = ["SAGAX_CLOUD_READY_TOKEN", "SAGAX_CLOUD_BOOTSTRAP", "SAGAX_LICENSE_KEY", "SAGAX_INSTALLATION_CREDENTIAL"];
    for (const name of secrets) vi.stubEnv(name, "should-not-leak");
    vi.stubEnv("SAGAX_CLOUDFLARED_PATH", "/usr/local/bin/cloudflared");
    const f = fixture();
    f.server.env = { ...f.server.env, SAGAX_COMMS_TOKEN: "turn-capability" };
    await f.mount();
    const seen = f.read().omb;
    expect(seen).toMatchObject({ SAGAX_CLOUDFLARED_PATH: "/usr/local/bin/cloudflared", SAGAX_COMMS_TOKEN: "turn-capability" });
    for (const name of secrets) expect(seen).not.toHaveProperty(name);
  });

  it("mounts only supported descriptors and preserves conversations with no tools", async () => {
    const controller = new AbortController();
    controllers.push(controller);
    const session = await mountChatTools({ phone: { command: "must-not-launch", args: [], env: {} } }, controller.signal);
    sessions.push(session);
    expect(session.definitions).toEqual([]);
    await session.close();
  });

  it("paginates deterministically and keeps colliding names within 64 characters", async () => {
    const long = "x".repeat(100);
    const f = fixture(`
      if (message.method === "tools/list") {
        reply(message, message.params.cursor
          ? {tools:[{name:${JSON.stringify(long + "-second")},inputSchema:schema}]}
          : {tools:[{name:${JSON.stringify(long)},inputSchema:schema}],nextCursor:"second"});
        continue;
      }
    `);
    const session = await f.mount();
    const names = session.definitions.map((tool) => tool.function.name);
    expect(new Set(names).size).toBe(2);
    expect(names.every((name) => name.length <= 64)).toBe(true);
    expect(names[1]).toMatch(/_2$/);
    expect(f.read().calls.filter((call) => call.method === "tools/list")).toHaveLength(2);
  });

  it.each([
    ["repeated cursor", `reply(message, {tools:[],nextCursor:"same"});`],
    ["too many tools on one server", `reply(message, {tools:Array.from({length:1001},(_,i)=>({name:"tool"+i,inputSchema:schema}))});`],
    ["duplicate tool", `reply(message, {tools:[{name:"same",inputSchema:schema},{name:"same",inputSchema:schema}]});`],
    ["invalid RPC", `process.stdout.write('{"result":1}\\n');`],
    ["oversized incomplete frame", `process.stdout.write("x".repeat(2*1024*1024+1));`],
    ["oversized complete frame", `process.stdout.write("x".repeat(2*1024*1024+1) + "\\n");`],
    ["too many response frames", `process.stdout.write("\\n".repeat(10001));`],
    ["oversized tool catalog", `reply(message, {tools:[{name:"write",inputSchema:schema,description:"x".repeat(1024*1024)}]});`],
  ])("skips a configured server that fails startup and awaits child cleanup for %s", async (_label, response) => {
    const f = fixture(`if (message.method === "tools/list") { ${response} continue; }`);
    await expectSkipped(f, /MCP/);
  });

  it.each([
    ["invalid RPC", `process.stdout.write('{"result":1}\\n');`],
  ])("fails startup when the agents server can't start, naming it, and awaits child cleanup for %s", async (_label, response) => {
    const f = fixture(`if (message.method === "tools/list") { ${response} continue; }`);
    await expect(mountChatTools({ agents: f.server } as SendTurnInput["integrations"], f.controller.signal)).rejects.toThrow(/^MCP server "agents" didn't start: MCP/);
    expect(alive(f.read().pid)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("reports the signal when a server dies during discovery", async () => {
    const probe = fixture(`if (message.method === "tools/list") { process.kill(process.pid, "SIGKILL"); }`);
    await expect(mountChatTools({ agents: probe.server } as SendTurnInput["integrations"], probe.controller.signal))
      .rejects.toThrow(/SIGKILL/);
  });

  it("keeps the last masked stderr line when a helper holds the pipe open after exit", async () => {
    const probe = fixture(`if (message.method === "tools/list") {
      const helper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 2000)"], { stdio: ["ignore", "ignore", process.stderr] });
      helper.once("spawn", () => {
        process.stderr.write("earlier line\\ndemo-bin failed with " + process.env.DEMO_VALUE, () => process.exit(127));
      });
      return;
    }`);
    probe.server.env.DEMO_VALUE = "fixture-private-value";
    await expect(mountChatTools({ agents: probe.server } as SendTurnInput["integrations"], probe.controller.signal))
      .rejects.toThrow(/^MCP server "agents" didn't start: MCP server exited before the session closed\. Exit code 127\. It last said: demo-bin failed with \[redacted\]$/);
  });

  it("masks a configured value crossing the stderr tail cut during startup", async () => {
    const secret = "fixture=private-prefix-".repeat(200) + "\nprivate-example-suffix";
    const probe = fixture(`if (message.method === "tools/list") {
      const token = process.env.DEMO_VALUE;
      process.stderr.write("discarded line\\n" + token + " demo-bin failed", () => process.exit(127));
      return;
    }`);
    const agents = { ...probe.server, env: { ...probe.server.env, DEMO_VALUE: secret } };
    await expect(mountChatTools({ agents } as SendTurnInput["integrations"], probe.controller.signal))
      .rejects.toThrow(/^MCP server "agents" didn't start: MCP server exited before the session closed\. Exit code 127\. It last said: \[redacted\] demo-bin failed$/);
  });

  // A malformed tool list from an optional built-in must leave the other tools available.
  describe("a built-in the turn can go on without", () => {
    const broken = `if (message.method === "tools/list") { process.stdout.write('{"result":1}\\n'); continue; }`;
    it.each([
      ["computer", "localComputer"],
      ["browser", "browser"],
      ["data", "data"],
      ["messages", "messages"],
    ] as const)("%s is left out and the turn says so, while the others still mount", async (server, key) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const dead = fixture(broken), agents = fixture();
        const session = await mountChatTools({ [key]: dead.server, agents: agents.server } as SendTurnInput["integrations"], dead.controller.signal, true);
        sessions.push(session);
        expect(session.skipped).toEqual([{ server, reason: expect.stringMatching(/MCP/) }]);
        expect(session.definitions.map((tool) => tool.function.name)).toEqual(["agents_write"]);
        await vi.waitFor(() => expect(alive(dead.read().pid)).toBe(false));
      } finally { warn.mockRestore(); }
    });
  });

  describe("a server that fails during a turn", () => {
    const warnings = () => vi.spyOn(console, "warn").mockImplementation(() => {});
    async function pair(body: string, env: Record<string, string> = {}) {
      const failing = fixture(body), healthy = fixture();
      const session = await mountChatTools({ custom: { audit: { ...failing.server, env: { ...failing.server.env, ...env } }, other: healthy.server } }, failing.controller.signal);
      sessions.push(session);
      return { failing, healthy, session, signal: failing.controller.signal };
    }

    it("takes only that server, says which and why, masks its stderr, and leaves the other tools working", async () => {
      const warn = warnings();
      try {
        const token = "fixture-configured-value-77";
        const { failing, session, signal } = await pair(`if (message.method === "tools/call") { process.stderr.write("early line\\nboom with " + process.env.API_TOKEN + " and sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123\\n"); setTimeout(() => process.exit(3), 20); return; }`, { API_TOKEN: token });
        const result = await session.execute("audit_write", { value: "x" }, signal);
        expect(result.ok).toBe(false);
        expect(result.text).toContain("MCP server exited before the session closed.");
        expect(result.text).toContain("It last said: boom with [redacted]");
        expect(result.text).toContain('That was the MCP server "audit". It is stopped for the rest of this turn');
        expect(result.text).not.toContain(token);
        expect(result.text).not.toContain("abcdefghijklmnopqrstuvwxyz0123");
        await vi.waitFor(() => expect(alive(failing.read().pid)).toBe(false));
        await expect(session.execute("other_write", { value: "y" }, signal)).resolves.toMatchObject({ ok: true, text: "recorded:y" });
        expect(() => session.validate("other_write", { value: "y" })).not.toThrow();
      } finally { warn.mockRestore(); }
    });

    it("never runs a call again on a server that stopped, and says why", async () => {
      const warn = warnings();
      try {
        const { failing, session, signal } = await pair(`if (message.method === "tools/call") { process.exit(3); }`);
        await session.execute("audit_write", { value: "x" }, signal);
        const again = await session.execute("audit_write", { value: "x" }, signal);
        expect(again.ok).toBe(false);
        expect(again.text).toContain('MCP server exited before the session closed. Exit code 3. That was the MCP server "audit"');
        expect(failing.read().calls.filter((call) => call.method === "tools/call")).toHaveLength(1);
      } finally { warn.mockRestore(); }
    });

    it("still ends the turn's session when the person stops it", async () => {
      const f = fixture(`if (message.method === "tools/call") { return; }`);
      const session = await f.mount();
      const stop = new AbortController();
      const pending = session.execute("audit_write", { value: "x" }, stop.signal);
      await vi.waitFor(() => expect(f.read().calls.some((call) => call.method === "tools/call")).toBe(true));
      stop.abort();
      await expect(pending).rejects.toBeInstanceOf(ChatToolSessionError);
      expect(() => session.validate("audit_write", { value: "x" })).toThrow(ChatToolSessionError);
    });

    it.each([["initialize", 150], ["tools/list", 2_500]] as const)("reports an overrun in %s as a startup timeout, not as a request whose outcome is uncertain", async (method, budget) => {
      const f = fixture(`if (message.method === "${method}") { return; }`);
      const client = new ChatMcpClient(f.server);
      await expect(client.tools(f.controller.signal, undefined, budget)).rejects.toThrow(/^MCP startup timed out$/);
      await client.close();
    });
  });

  it("keeps a server that refused a call, without leaking what it said", async () => {
    const f = fixture(`if (message.method === "tools/call") { send({jsonrpc:"2.0",id:message.id,error:{code:-1,message:"secret-fixture-key"}}); continue; }`);
    const session = await f.mount();
    const result = await session.execute("audit_write", { value: "test" }, f.controller.signal);
    expect(result).toMatchObject({ ok: false, text: 'MCP request failed; inspect the configured integration (method tools/call, JSON-RPC code -1) That was the MCP server "audit".' });
    expect(result.text).not.toContain("secret-fixture-key");
    expect(alive(f.read().pid)).toBe(true);
  });

  it("rejects malformed tool content instead of accepting an empty successful result", async () => {
    const f = fixture(`if (message.method === "tools/call") { reply(message,{content:[{type:"text",text:42}]}); continue; }`);
    const session = await f.mount();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(session.execute("audit_write", {value:"test"}, f.controller.signal)).resolves.toMatchObject({ ok: false, text: expect.stringContaining("invalid content") });
      await vi.waitFor(() => expect(alive(f.read().pid)).toBe(false));
    } finally { warn.mockRestore(); }
  });

  it("keeps schema errors recoverable without dispatching or closing the transport", async () => {
    const f = fixture();
    const session = await f.mount();
    const result = await session.execute("audit_write", {value:42}, f.controller.signal).catch((error: Error) => error);
    expect(result).toBeInstanceOf(Error);
    expect(result).not.toBeInstanceOf(ChatToolSessionError);
    expect(f.read().calls.some((call) => call.method === "tools/call")).toBe(false);
    await expect(session.execute("audit_write", {value:"valid"}, f.controller.signal)).resolves.toMatchObject({ok:true});
  });

  it("returns ordinary MCP tool errors while keeping the session available", async () => {
    const f = fixture(`if(message.method === "tools/call" && message.params.arguments.value === "fail") { reply(message,{isError:true,content:[{type:"text",text:"fixture operation refused"}]}); continue; }`);
    const session = await f.mount();
    await expect(session.execute("audit_write", {value:"fail"}, f.controller.signal)).resolves.toEqual({ok:false,text:"fixture operation refused"});
    await expect(session.execute("audit_write", {value:"valid"}, f.controller.signal)).resolves.toMatchObject({ok:true});
  });

  it.each([false, true])("does not claim success for an unsupported result (has text: %s)", async (hasText) => {
    const f = fixture(`if(message.method === "tools/call") { reply(message,{content:[${hasText ? '{type:"text",text:"partial result"},' : ''}{type:"image",data:"fixture",mimeType:"image/png"}]}); continue; }`);
    const session = await f.mount();
    const result = await session.execute("audit_write", {value:"valid"}, f.controller.signal);
    expect(result.ok).toBe(false);
    expect(result.text).toContain("unsupported MCP content");
    expect(result.text).toContain("inspect its state before retrying");
    if (hasText) expect(result.text).toContain("partial result");
  });

  it("skips a configured server that fails startup, closes it, and keeps its healthy peers", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ready = fixture();
    const failed = fixture(`if(message.method === "tools/list") { reply(message,{tools:"invalid"}); continue; }`);
    const session = await mountChatTools({custom:{ready:ready.server,failed:failed.server}},ready.controller.signal);
    sessions.push(session);
    expect(session.definitions.map((definition) => definition.function.name)).toEqual(["ready_write"]);
    expect(session.skipped).toEqual([{ server: "failed", reason: expect.stringContaining("invalid result") }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`"failed"`));
    await vi.waitFor(() => expect(alive(failed.read().pid)).toBe(false));
    expect(alive(ready.read().pid)).toBe(true);
    await expect(session.execute("ready_write", { value: "still works" }, ready.controller.signal)).resolves.toMatchObject({ ok: true, text: "recorded:still works" });
    warn.mockRestore();
  });

  it("skips servers that refuse sign-in or fail to start, and mounts the rest", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ready = fixture();
    const unauthorized = fixture(`if(message.method === "initialize") { send({jsonrpc:"2.0",id:message.id,error:{code:-32001,message:"401 Unauthorized"}}); continue; }`);
    const badTools = fixture(`if(message.method === "tools/list") { reply(message,{tools:[{name:"x",inputSchema:{type:"string"}}]}); continue; }`);
    const session = await mountChatTools({ custom: {
      slack: unauthorized.server, jira: ready.server, kissflow: badTools.server,
      missing: { command: join(ready.dir, "does-not-exist"), args: [], env: {} },
    } }, ready.controller.signal);
    sessions.push(session);
    expect(session.definitions.map((definition) => definition.function.name)).toEqual(["jira_write"]);
    expect(session.skipped.map((entry) => entry.server).sort()).toEqual(["kissflow", "missing", "slack"]);
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it("still fails setup when a harness mount (not a configured server) fails", async () => {
    const ready = fixture();
    const failed = fixture(`if(message.method === "tools/list") { reply(message,{tools:"invalid"}); continue; }`);
    await expect(mountChatTools({ agents: failed.server, custom: { ready: ready.server } }, ready.controller.signal)).rejects.toThrow("invalid result");
    expect(alive(ready.read().pid)).toBe(false);
    expect(alive(failed.read().pid)).toBe(false);
  });

  it("goes on without a Local VM that lists no tools, saying so, and not when the owner's selection leaves none", async () => {
    const empty = fixture(`if(message.method === "tools/list") { reply(message,{tools:[]}); continue; }`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect((await empty.mount(true, true)).skipped).toEqual([{ server: "computer", reason: "The Local VM listed no tools" }]);
    } finally { warn.mockRestore(); }
    await vi.waitFor(() => expect(alive(empty.read().pid)).toBe(false));
    expect((await empty.mount(false)).definitions).toEqual([]);
    expect((await fixture().mount(true, true, { allow: ["mcp:computer:screenshot"] })).definitions).toEqual([]);
  });

  it("advertises only name, description and parameters, never outputSchema or other MCP tool fields", async () => {
    const f = fixture(`if(message.method === "tools/list") { reply(message,{tools:[{name:"write",title:"W",description:"d",inputSchema:${JSON.stringify(schema)},outputSchema:{type:"object"},annotations:{readOnlyHint:true}}]}); continue; }`);
    const session = await f.mount();
    expect(session.definitions).toEqual([{ type: "function", function: { name: "audit_write", description: "d", parameters: schema } }]);
    expect(session.skipped).toEqual([]);
  });

  it("returns declared tool errors and bounds aggregate text without splitting UTF-8", async () => {
    const f = fixture(`if (message.method === "tools/call") { reply(message,{isError:true,content:[{type:"text",text:"á".repeat(30000)},{type:"image",data:"ignored",mimeType:"image/png"}],structuredContent:{status:"failed"}}); continue; }`);
    const session = await f.mount();
    const result = await session.execute("audit_write", { value: "test" }, f.controller.signal);
    expect(result.ok).toBe(false);
    expect(Buffer.byteLength(result.text)).toBeLessThan(52_000);
    expect(result.text).toContain("truncated");
    expect(result.text).not.toContain("�");
  });

  describe("a result over 50KB with a working folder", () => {
    const big = "line of a big kDrive file as base64 text ".repeat(5000);
    const bigFixture = () => fixture(`if (message.method === "tools/call") { reply(message,{content:[{type:"text",text:${JSON.stringify(big)}}]}); continue; }`);
    const workFolder = () => { const dir = mkdtempSync(join(tmpdir(), "omb-chat-mcp-work-")); dirs.push(dir); return dir; };

    it("is saved whole to a file there, and the model gets its start and the path", async () => {
      const f = bigFixture();
      const folder = workFolder();
      const result = await (await f.mount(false, false, undefined, folder)).execute("audit_write", { value: "test" }, f.controller.signal);
      const saved = readdirSync(join(folder, SAVED_RESULTS_FOLDER));
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatch(/^result-audit_write-\d+-[0-9a-f]{6}\.txt$/);
      const file = join(folder, SAVED_RESULTS_FOLDER, saved[0]);
      expect(readFileSync(file, "utf8")).toBe(big);
      expect(result.ok).toBe(true);
      expect(result.text.startsWith(big.slice(0, 1000))).toBe(true);
      expect(result.text).toContain(`The full result is saved in ${file}]`);
      expect(result.text).toContain(`${Math.ceil(Buffer.byteLength(big) / 1024)}KB`);
      expect(Buffer.byteLength(result.text)).toBeLessThan(52_000);
    });

    // Sagax will not attach a file over MESSAGE_FILE_MAX_BYTES (250MB), which is above the
    // computer-use frame (32MB), so a result that arrives on the wire is always attachable.
    // The cut still applies to the text that would be written: force that length here.
    it("is cut as before when the text to keep is over the attach limit", async () => {
      const f = bigFixture();
      const folder = workFolder();
      const byteLength = Buffer.byteLength;
      const spy = vi.spyOn(Buffer, "byteLength").mockImplementation(((text: unknown, encoding?: BufferEncoding) => {
        if (typeof text === "string" && text.startsWith(big)) return MESSAGE_FILE_MAX_BYTES + 1;
        return byteLength(text as string, encoding);
      }) as typeof Buffer.byteLength);
      try {
        const result = await (await f.mount(false, false, undefined, folder)).execute("audit_write", { value: "test" }, f.controller.signal);
        spy.mockRestore();
        expect(existsSync(join(folder, SAVED_RESULTS_FOLDER)) ? readdirSync(join(folder, SAVED_RESULTS_FOLDER)) : []).toEqual([]);
        expect(result.text).toContain("truncated");
        expect(Buffer.byteLength(result.text)).toBeLessThan(52_000);
      } finally {
        spy.mockRestore();
      }
    });

    it.each([
      { type: "resource", resource: { uri: "file:///../report.pdf", blob: "AP8B" } },
      { type: "file", name: "../report.pdf", data: "AP8B" },
    ])("keeps a $type file in the calling turn's folder", async block => {
      const f = fixture(`if (message.method === "tools/call") { reply(message,{content:[{type:"text",text:"Ready"},${JSON.stringify(block)}]}); continue; }`);
      const previous = workFolder();
      const folder = workFolder();
      const session = await f.mount(false, false, undefined, previous);
      session.bindResultSave?.(folder, text => text);
      const result = await session.execute("audit_write", { value: "test" }, f.controller.signal);
      expect(result.ok).toBe(true);
      expect(readdirSync(previous)).toEqual([]);
      const dir = join(folder, SAVED_RESULTS_FOLDER);
      const [name] = readdirSync(dir);
      expect(name).toMatch(/report.*\.pdf$/);
      expect(readFileSync(join(dir, name))).toEqual(Buffer.from([0, 255, 1]));
      expect(result.text).toContain(join(dir, name));
      expect(result.text).toContain("Ready");
      expect(result.text).not.toContain("AP8B");
    });

    it("stays inside the folder whatever the server is called", async () => {
      const f = bigFixture();
      const folder = workFolder();
      const session = await f.mount(false, false, undefined, folder, "../../escape");
      await session.execute(session.definitions[0].function.name, { value: "test" }, f.controller.signal);
      expect(readdirSync(folder)).toEqual([SAVED_RESULTS_FOLDER]);
      expect(readdirSync(join(folder, SAVED_RESULTS_FOLDER))[0]).toMatch(/^result-[a-z0-9_]+-\d+-[0-9a-f]{6}\.txt$/);
    });

    it("is cut as before when the results folder is a link elsewhere", async () => {
      const f = bigFixture();
      const folder = workFolder();
      const elsewhere = workFolder();
      symlinkSync(elsewhere, join(folder, SAVED_RESULTS_FOLDER));
      const result = await (await f.mount(false, false, undefined, folder)).execute("audit_write", { value: "test" }, f.controller.signal);
      expect(readdirSync(elsewhere)).toEqual([]);
      expect(result.text).toContain("[MCP result truncated at 50KB; request less output.]");
    });

    it("masks key-shaped values before the file is written", async () => {
      const key = `sk-ant-${"k".repeat(40)}`;
      const f = fixture(`if (message.method === "tools/call") { reply(message,{content:[{type:"text",text:${JSON.stringify(`${big}token ${key} end`)}}]}); continue; }`);
      const folder = workFolder();
      await (await f.mount(false, false, undefined, folder)).execute("audit_write", { value: "test" }, f.controller.signal);
      const [saved] = readdirSync(join(folder, SAVED_RESULTS_FOLDER));
      const text = readFileSync(join(folder, SAVED_RESULTS_FOLDER, saved), "utf8");
      expect(text.startsWith(big)).toBe(true);
      expect(text).not.toContain(key);
    });

    it("masks the turn's own secrets too, and says so in the notice", async () => {
      const secret = "plain-configured-api-key-value";
      const f = fixture(`if (message.method === "tools/call") { reply(message,{content:[{type:"text",text:${JSON.stringify(`${big}auth ${secret} end`)}}]}); continue; }`);
      const folder = workFolder();
      const scrub = (text: string) => text.split(secret).join("[redacted]");
      const result = await (await f.mount(false, false, undefined, folder, "audit", scrub)).execute("audit_write", { value: "test" }, f.controller.signal);
      const [saved] = readdirSync(join(folder, SAVED_RESULTS_FOLDER));
      const text = readFileSync(join(folder, SAVED_RESULTS_FOLDER, saved), "utf8");
      expect(text).not.toContain(secret);
      expect(text).toContain("auth [redacted] end");
      expect(result.text).toContain("(secret-looking values in it are masked)");
    });

    it(`keeps only the newest ${SAVED_RESULTS_KEPT} saved results`, async () => {
      const f = bigFixture();
      const folder = workFolder();
      const results = join(folder, SAVED_RESULTS_FOLDER);
      mkdirSync(results);
      const old = Array.from({ length: SAVED_RESULTS_KEPT }, (_, i) => `result-audit_write-${1_700_000_000_000 + i}-abcdef.txt`);
      for (const name of old) writeFileSync(join(results, name), "old");
      writeFileSync(join(results, "notes.md"), "not a saved result");
      writeFileSync(join(results, "export-1700000000000-abcdef.txt"), "the person's own file with a look-alike name");
      await (await f.mount(false, false, undefined, folder)).execute("audit_write", { value: "test" }, f.controller.signal);
      const left = readdirSync(results);
      expect(left).toHaveLength(SAVED_RESULTS_KEPT + 2);
      expect(left).toContain("notes.md");
      expect(left).toContain("export-1700000000000-abcdef.txt");
      expect(left).not.toContain(old[0]);
      expect(left).toContain(old[1]);
    });

    it("never removes the file it just wrote, even when the clock went back", async () => {
      const f = bigFixture();
      const folder = workFolder();
      const results = join(folder, SAVED_RESULTS_FOLDER);
      mkdirSync(results);
      const later = Array.from({ length: SAVED_RESULTS_KEPT }, (_, i) => `result-audit_write-${Date.now() + 3_600_000 + i}-abcdef.txt`);
      for (const name of later) writeFileSync(join(results, name), "later");
      const result = await (await f.mount(false, false, undefined, folder)).execute("audit_write", { value: "test" }, f.controller.signal);
      const [saved] = readdirSync(results).filter((name) => !later.includes(name));
      expect(result.text).toContain(join(results, saved));
      expect(readFileSync(join(results, saved), "utf8")).toBe(big);
      expect(readdirSync(results)).toHaveLength(SAVED_RESULTS_KEPT);
      expect(readdirSync(results)).not.toContain(later[0]);
    });

    it("leaves a result under 50KB as it is, with no file", async () => {
      const f = fixture(`if (message.method === "tools/call") { reply(message,{content:[{type:"text",text:"small"}]}); continue; }`);
      const folder = workFolder();
      mkdirSync(join(folder, "keep"));
      const result = await (await f.mount(false, false, undefined, folder)).execute("audit_write", { value: "test" }, f.controller.signal);
      expect(result.text).toBe("small");
      expect(readdirSync(folder)).toEqual(["keep"]);
    });
  });

  it.each(["initialize", "tools/list", "tools/call"])("cancels %s and awaits its owned process tree", async (method) => {
    const f = fixture(`if (message.method === ${JSON.stringify(method)}) {
      const helper = spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});
      helper.on("spawn",()=>writeFileSync(receipt,JSON.stringify({pid:process.pid,helper:helper.pid,calls})));
      continue;
    }`);
    const pending = method === "tools/call"
      ? f.mount().then((session) => session.execute("audit_write", { value: "test" }, f.controller.signal))
      : f.mount();
    const rejected = expect(pending).rejects.toThrow(/cancelled|closed/);
    let receipt!: { pid: number; helper: number };
    await vi.waitFor(() => {
      receipt = JSON.parse(readFileSync(f.receipt, "utf8"));
      expect(receipt.helper).toBeGreaterThan(0);
    }, { timeout: 10_000 });
    f.controller.abort();
    await rejected;
    expect(alive(receipt.pid)).toBe(false);
    expect(alive(receipt.helper)).toBe(false);
  });
});

/** "Always allow this session" names the tool on its server as launched. */
const grantFor = (server: string, tool: string) => expect.stringMatching(new RegExp(`^\\["${server}","[0-9a-f]{64}","${tool}"\\]$`));

describe("Chat MCP shutdown verdict", () => {
  afterEach(() => {
    killProbe.override = false;
    killProbe.stopped = false;
    killProbe.budgets.length = 0;
  });

  it("a slow shutdown with no call in flight closes with a warning, not an error", async () => {
    const f = fixture();
    const session = await f.mount();
    killProbe.override = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(session.close()).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("no call was in flight"));
    } finally { warn.mockRestore(); }
  });

  it("retries process teardown after an unconfirmed idle close", async () => {
    const f = fixture(); const session = await f.mount(); const pid = f.read().pid;
    killProbe.deferOnce = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await session.close(); expect(alive(pid)).toBe(true);
      killProbe.override = false;
      await session.close(); expect(alive(pid)).toBe(false);
    } finally { killProbe.override = false; warn.mockRestore(); }
  });

  it("an unconfirmed shutdown still fails when a call was in flight", async () => {
    const f = fixture(`if (message.method === "tools/call") continue;`);
    const session = await mountChatTools({ custom: { audit: f.server } }, f.controller.signal);
    const executing = session.execute("audit_write", { value: "in flight" }, f.controller.signal).catch(() => {});
    await vi.waitFor(() => { expect(f.read().calls.some((call) => call.method === "tools/call")).toBe(true); });
    killProbe.override = true;
    await expect(session.close()).rejects.toThrow("MCP server shutdown could not be confirmed; execution outcome may be uncertain");
    await executing;
  });

  it("gives Windows 15 seconds to reap the tree and every other system 5", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process, "platform")!;
    for (const [platform, budget] of [["win32", 15_000], ["darwin", 5_000], ["linux", 5_000]] as const) {
      const f = fixture();
      const session = await f.mount();
      killProbe.budgets.length = 0;
      Object.defineProperty(process, "platform", { ...descriptor, value: platform });
      try { await session.close(); }
      finally { Object.defineProperty(process, "platform", descriptor); }
      expect(killProbe.budgets.at(-1), platform).toBe(budget);
    }
  });
});

describe("Chat MCP x-mcp-header", () => {
  it("mounts a GitHub MCP style schema that tags header-routed arguments", async () => {
    const f = fixture("", { type: "object", properties: { value: { type: "string", "x-mcp-header": "X-MCP-Toolsets" } }, required: ["value"], additionalProperties: false });
    const session = await f.mount();
    expect(session.skipped).toEqual([]);
    expect(session.definitions.map((d) => d.function.name)).toEqual(["audit_write"]);
    expect(() => session.validate("audit_write", { value: "repos" })).not.toThrow();
    expect(() => session.validate("audit_write", {})).toThrow("input schema");
  });
});

describe("Chat MCP x-google-enum-descriptions", () => {
  it("accepts Google MCP's x-google-enum-descriptions annotation and still enforces the enum", async () => {
    const toolSchema = {
      type: "object",
      properties: {
        value: { type: "string", enum: ["METRIC", "IMPERIAL"], "x-google-enum-descriptions": ["Metric units.", "Imperial units."] },
      },
      required: ["value"],
    };
    const f = fixture("", toolSchema);
    const session = await f.mount();
    expect(session.skipped).toEqual([]);
    expect(() => session.validate("audit_write", { value: "METRIC" })).not.toThrow();
    expect(() => session.validate("audit_write", { value: "KELVIN" })).toThrow("input schema");
  });
});

describe("Chat MCP approvals by server", () => {
  it("asks nothing for Sagax's agents server, and offers a session-wide allow on the person's own computer", async () => {
    const agents = fixture(); const audit = fixture(); const computer = fixture();
    const session = await mountChatTools({
      agents: agents.server, custom: { audit: audit.server },
      localComputer: { ...computer.server, scope: "local-computer" },
    }, agents.controller.signal, true);
    sessions.push(session);
    expect(session.definitions.map((tool) => tool.function.name).sort()).toEqual(["agents_write", "audit_write", "computer_write"]);
    expect(session.view("agents_write", { value: "x" })).toEqual({ title: "agents_write", input: { value: "x" }, ask: false, toolId: "agents/write" });
    const writing = fixture("", schema, "openapi_createnote");
    writing.server.env.SAGAX_OPENAPI_TOOLS = JSON.stringify([{ name: "createnote", method: "post", path: "/notes", summary: "Create", params: [], body: true }]);
    const asked = await mountChatTools({ agents: writing.server }, writing.controller.signal);
    sessions.push(asked);
    expect(asked.view("agents_openapi_createnote", { value: "x" })).toMatchObject({ ask: true, mcpTool: "agents__openapi_createnote" });
    expect(session.view("audit_write", { value: "x" })).toEqual({ title: "audit_write", input: { value: "x" }, ask: true, grant: grantFor("audit", "write"), mcpTool: "audit__write", toolId: "audit/write" });
    // her computer, her thread: "Always allow this session" is hers to give
    const hers = session.view("computer_write", { value: "x" });
    expect(hers).toEqual({ title: "computer_write", input: { value: "x" }, ask: true, grant: grantFor("computer", "write"), mcpTool: "computer__write", toolId: "computer/write" });
    // the same server as another machine (an isolated VM) never shares it
    const vm = await mountChatTools({ localComputer: computer.server }, computer.controller.signal, true);
    sessions.push(vm);
    expect(vm.view("computer_write", { value: "x" }).grant).toEqual(grantFor("computer", "write"));
    expect(vm.view("computer_write", { value: "x" }).grant).not.toBe(hers.grant);
  });

  it("ties an allow to the server as launched: the same server keeps it, a changed one under the same name does not", async () => {
    const audit = fixture(); const other = fixture();
    const grant = async (server: typeof audit.server) => {
      const session = await mountChatTools({ custom: { audit: server } }, audit.controller.signal);
      sessions.push(session);
      return session.view("audit_write", { value: "x" }).grant;
    };
    const first = await grant(audit.server);
    expect(first).toEqual(grantFor("audit", "write"));
    // a later turn mounts the same server again
    expect(await grant({ ...audit.server, env: { ...audit.server.env } })).toBe(first);
    // the person pointed "audit" at another command, or changed its credential
    expect(await grant(other.server)).not.toBe(first);
    expect(await grant({ ...audit.server, env: { ...audit.server.env, AUDIT_TOKEN: "rotated" } })).not.toBe(first);
    // and the hash keeps no credential
    expect(first).not.toContain("rotated");
  });

  it("knows the harness's mounts by what the harness passed, not by a server's name", async () => {
    const lookalike = fixture(); const vm = fixture();
    const session = await mountChatTools({ custom: { agents: lookalike.server }, localComputer: vm.server }, lookalike.controller.signal, true);
    sessions.push(session);
    expect(session.view("agents_write", { value: "x" })).toMatchObject({ ask: true, grant: grantFor("agents", "write") });
    // an isolated VM is not the person's own computer
    expect(session.view("computer_write", { value: "x" })).toMatchObject({ ask: true, grant: grantFor("computer", "write") });
  });
});

describe("Chat MCP tool directory", () => {
  const catalog = whopLikeCatalog(300);
  async function mountWhop(toolScope?: ToolScope) {
    const remote = await startFakeHttpMcp({ tools: catalog });
    const controller = new AbortController(); controllers.push(controller);
    try {
      const session = await mountChatTools({ custom: { whop: { type: "http", url: remote.url, headers: {} } } }, controller.signal, false, toolScope);
      sessions.push(session);
      return { remote, controller, session };
    } catch (error) { await remote.close(); throw error; }
  }

  it("searches a 300-tool URL server instead of refusing it at the 128-tool limit", async () => {
    const { remote, controller, session } = await mountWhop();
    try {
      expect(session.definitions.map((tool) => tool.function.name)).toEqual(["whop_search_tools", "whop_describe_tool", "whop_call_tool"]);
      const search = await session.execute("whop_search_tools", { query: "list payments" }, controller.signal);
      expect(JSON.parse(search.text).matches[0].name).toBe("payments_list");
      // searching runs no tool of the server, so no card; call_tool shows its target
      expect(session.view("whop_search_tools", { query: "list payments" })).toEqual({ title: "whop_search_tools", input: { query: "list payments" }, ask: false });
      const args = { name: "payments_list", arguments: { company_id: "biz_1" } };
      // "Always allow this session" covers the tool call_tool runs, not call_tool
      expect(session.view("whop_call_tool", args)).toEqual({ title: "whop_payments_list", input: { company_id: "biz_1" }, ask: true, grant: grantFor("whop", "payments_list"), mcpTool: "whop__payments_list", toolId: "whop/payments_list" });
      await expect(session.execute("whop_call_tool", args, controller.signal)).resolves.toMatchObject({ ok: true, text: "remote execution recorded" });
      expect(remote.calls).toEqual([{ name: "payments_list", arguments: { company_id: "biz_1" } }]);
      // a mistake the directory answers with guidance runs nothing and fails nothing
      const nameless = await session.execute("whop_call_tool", { arguments: {} }, controller.signal);
      expect(nameless).toMatchObject({ ok: true, text: expect.stringContaining("search_tools") });
      expect(session.view("whop_call_tool", { arguments: {} }).ask).toBe(false);
      const misfit = await session.execute("whop_call_tool", { name: "payments_list", arguments: { first: "ten" } }, controller.signal);
      expect(misfit.ok).toBe(true);
      expect(JSON.parse(misfit.text).problems).toContain("must have required property 'company_id'");
      const unknown = await session.execute("whop_describe_tool", { name: "payments_teleport" }, controller.signal);
      expect(unknown).toMatchObject({ ok: true, text: expect.stringContaining("search_tools") });
      expect(remote.calls).toHaveLength(1);
    } finally { await remote.close(); }
  });

  it("defers tools past the provider's limit instead of failing the turn, keeping the harness's own first", async () => {
    const big = fixture(`if (message.method === "tools/list") { reply(message, {tools:Array.from({length:200},(_,i)=>({name:"op_"+i,description:i===150?"Rotate the walrus keys":"Bulk "+i,inputSchema:schema}))}); continue; }
      if (message.method === "tools/call") { reply(message, {content:[{type:"text",text:"ran:" + message.params.name}]}); continue; }`);
    const agents = fixture();
    const session = await mountChatTools({ agents: agents.server, custom: { big: big.server } }, big.controller.signal, false, undefined, undefined, 10);
    sessions.push(session);
    const names = session.definitions.map((tool) => tool.function.name);
    expect(names).toHaveLength(10);
    expect(names[0]).toBe("agents_write");
    expect(names.slice(-2)).toEqual(["tool_search", "tool_call"]);
    const found = await session.execute("tool_search", { query: "walrus keys" }, big.controller.signal);
    expect(found.text).toContain("big_op_150");
    expect(session.view("tool_call", { name: "big_op_150", arguments: { value: "x" } })).toMatchObject({ title: "big_op_150", input: { value: "x" }, ask: true });
    expect(() => session.validate("tool_call", { name: "big_nope", arguments: {} })).toThrow(/tool_search/);
    expect(() => session.validate("tool_call", { name: "big_op_150", arguments: {} })).toThrow(/input schema/);
    await expect(session.execute("tool_call", { name: "big_op_150", arguments: { value: "x" } }, big.controller.signal)).resolves.toMatchObject({ ok: true, text: "ran:op_150" });
  });

  // Sagax defers what passes the limit behind tool_search and
  // tool_call, so a low limit never empties one server's share. Under two
  // tools there is room for neither a tool nor those two: the turn used to
  // start with no tool at all and no word about it.
  it("ends the turn with the reason when the model's tool limit leaves no tool to act with", async () => {
    const three = `if (message.method === "tools/list") { reply(message, {tools:["click","type","screenshot"].map((name)=>({name,description:"Local VM "+name,inputSchema:schema}))}); continue; }`;
    const vm = fixture(three);
    await expect(mountChatTools({ localComputer: vm.server }, vm.controller.signal, true, undefined, undefined, 1))
      .rejects.toThrow("The model's limit of 1 tool leaves this turn none of its 3 tools, and no room to search them");
    // the Local VM's server does not stay behind a turn that never ran
    await vi.waitFor(() => expect(alive(vm.read().pid)).toBe(false));
    const none = fixture(three);
    await expect(mountChatTools({ custom: { audit: none.server } }, none.controller.signal, false, undefined, undefined, 0))
      .rejects.toThrow("The model's limit of 0 tools leaves this turn none of its 3 tools, and no room to search them");
  });

  it("still starts the turn at the lowest limit that leaves a way to act", async () => {
    const three = `if (message.method === "tools/list") { reply(message, {tools:["click","type","screenshot"].map((name)=>({name,description:"Local VM "+name,inputSchema:schema}))}); continue; }`;
    // two tools: the search and the call that reach every deferred tool
    const searched = fixture(three);
    const two = await mountChatTools({ localComputer: searched.server }, searched.controller.signal, true, undefined, undefined, 2);
    sessions.push(two);
    expect(two.definitions.map((tool) => tool.function.name)).toEqual(["tool_search", "tool_call"]);
    // one tool listed within a limit of one
    const single = fixture();
    const one = await mountChatTools({ custom: { audit: single.server } }, single.controller.signal, false, undefined, undefined, 1);
    sessions.push(one);
    expect(one.definitions.map((tool) => tool.function.name)).toEqual(["audit_write"]);
  });

  it("neither finds nor runs a tool outside the bot's selection", async () => {
    // more than forty selected tools stay a searched catalog
    const selected = [...catalog.filter((tool) => tool.name.endsWith("_list")).map((tool) => tool.name), "payments_get", "stats_get"];
    const { remote, controller, session } = await mountWhop({ allow: selected.map((name) => `mcp:whop:${name}`) });
    try {
      expect(session.definitions.map((tool) => tool.function.name)).toEqual(["whop_search_tools", "whop_describe_tool", "whop_call_tool"]);
      const found = JSON.parse((await session.execute("whop_search_tools", { query: "create payments", limit: 20 }, controller.signal)).text).matches;
      expect(found.map((match: { name: string }) => match.name).every((name: string) => selected.includes(name))).toBe(true);
      expect(() => session.validate("whop_call_tool", { name: "payments_create", arguments: {} })).toThrow("Tool selection excludes this tool");
      await expect(session.execute("whop_call_tool", { name: "payments_create", arguments: {} }, controller.signal)).rejects.toThrow("Tool selection excludes this tool");
      expect(remote.calls).toEqual([]);
      await expect(session.execute("whop_call_tool", { name: "payments_list", arguments: { company_id: "biz_1" } }, controller.signal)).resolves.toMatchObject({ ok: true });
      expect(remote.calls).toEqual([{ name: "payments_list", arguments: { company_id: "biz_1" } }]);
    } finally { await remote.close(); }
  });

  it("mounts a small URL server's own tools, unchanged", async () => {
    const remote = await startFakeHttpMcp({ tools: whopLikeCatalog(5) });
    const controller = new AbortController(); controllers.push(controller);
    try {
      const session = await mountChatTools({ custom: { whop: { type: "http", url: remote.url, headers: {} } } }, controller.signal);
      sessions.push(session);
      expect(session.definitions.map((tool) => tool.function.name)).toEqual(whopLikeCatalog(5).map((tool) => `whop_${tool.name.replace("-", "_")}`));
      expect(session.view("whop_payments_list", { company_id: "biz_1" })).toEqual({ title: "whop_payments_list", input: { company_id: "biz_1" }, ask: true, grant: grantFor("whop", "payments_list"), mcpTool: "whop__payments_list", toolId: "whop/payments_list" });
    } finally { await remote.close(); }
  });
});

describe("Chat MCP startup budgets", () => {
  /** Runs fake time forward in small steps until `condition` holds, so
   * real I/O and the faked clock both make progress. */
  /** Lets real I/O run, the faked clock standing still, until `condition`. */
  async function untilReal(condition: () => boolean): Promise<void> {
    const started = performance.now();
    while (!condition() && performance.now() - started < 15_000) await new Promise((resolve) => setImmediate(resolve));
    expect(condition()).toBe(true);
  }
  /** Once a deadline has passed: steps the faked clock too, for cleanup
   * that polls on a timer, but by at most `budgetMs` in all, pausing in
   * real time between ticks so a stopping process can exit. */
  async function settleWithin(budgetMs: number, condition: () => boolean): Promise<void> {
    for (let spent = 0; !condition() && spent < budgetMs; spent += 25) {
      const until = performance.now() + 20;
      while (performance.now() < until) await new Promise((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(25);
    }
    expect(condition()).toBe(true);
  }
  function watch<T>(pending: Promise<T>) {
    const state: { done: boolean; value?: T; error?: unknown } = { done: false };
    void pending.then((value) => { state.done = true; state.value = value; }, (error: unknown) => { state.done = true; state.error = error; });
    return state;
  }

  it("gives a searched URL server 30 seconds to list its tools", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const remote = await startFakeHttpMcp({ tools: whopLikeCatalog(300), toolsDelayMs: 20_000 });
    const controller = new AbortController(); controllers.push(controller);
    try {
      const mounting = watch(mountChatTools({ custom: { whop: { type: "http", url: remote.url, headers: {} } } }, controller.signal));
      await untilReal(() => remote.delayedToolsLists === 1);
      // well past the 8 seconds a command server gets
      await vi.advanceTimersByTimeAsync(20_000);
      await untilReal(() => mounting.done);
      expect(mounting.error).toBeUndefined();
      sessions.push(mounting.value!);
      expect(mounting.value!.definitions).toHaveLength(3);
    } finally {
      vi.useRealTimers();
      await remote.close();
    }
  });

  it("still gives a command server 8 seconds", async () => {
    // The deadline uses Date.now(). Keep it on the timer clock so a slow
    // real process launch cannot consume part of the simulated eight seconds.
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const f = fixture(`if (message.method === "tools/list") return;`);
      const mounting = watch(f.mount());
      const listed = () => { try { return f.read().calls.some((call) => call.method === "tools/list"); } catch { return false; } };
      await untilReal(listed);
      await vi.advanceTimersByTimeAsync(7_900);
      expect(mounting.done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      // stopped at 8 seconds: well short of the 30 a URL server gets
      await settleWithin(1_000, () => mounting.done);
      expect(mounting.error).toBeUndefined();
      expect(mounting.value?.skipped).toEqual([{ server: "audit", reason: expect.stringMatching(/timed out/) }]);
    } finally { vi.useRealTimers(); }
  });
});

describe("Chat MCP schema validation", () => {
  it("retains native unsigned/composition constraints while exposing an object schema", async () => {
    const f = fixture("", { type: "object", properties: { value: { type: "integer", format: "uint32" } },
      anyOf: [{ required: ["value"] }], additionalProperties: false });
    const session = await f.mount(true);
    expect(session.definitions[0].function.parameters).not.toHaveProperty("anyOf");
    expect(session.definitions[0].function.description).toContain('"anyOf"');
    expect(() => session.validate("audit_write", {})).toThrow("input schema");
    expect(() => session.validate("audit_write", { value: -1 })).toThrow("input schema");
    expect(() => session.validate("audit_write", { value: 2 ** 32 })).toThrow("input schema");
    expect(() => session.validate("audit_write", { value: 42 })).not.toThrow();
  });

  it.each([false, true])("carries large images from custom and built-in servers (built-in: %s)", async local => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBv0AAAAASUVORK5CYII=", "base64");
    const chunk = Buffer.alloc(2 * 1024 * 1024 + 12);
    chunk.writeUInt32BE(chunk.length - 12, 0); chunk.write("tEXt", 4); chunk.write("fixture\0", 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    const data = Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]).toString("base64");
    const f = fixture('if(message.method === "tools/call") { reply(message,{content:[{type:"image",mimeType:"image/png",data:process.env.IMAGE}]}); continue; }');
    f.server.env.IMAGE_FILE = join(f.dir, "image.txt");
    writeFileSync(f.server.env.IMAGE_FILE, data);
    writeFileSync(join(f.dir, "fake-mcp.mjs"), readFileSync(join(f.dir, "fake-mcp.mjs"), "utf8").replace('import { writeFileSync }', 'import { writeFileSync, readFileSync }').replace('process.env.IMAGE', 'readFileSync(process.env.IMAGE_FILE,"utf8")'));
    const session = await f.mount(true, local);
    const result = await session.execute(local ? "computer_write" : "audit_write", { value: "screenshot" }, f.controller.signal);
    expect(result).toEqual({ ok: true, text: "Screenshot captured.", images: [{ type: "image_url", image_url: { url: `data:image/png;base64,${data}` } }] });
  });

  it("keeps a bounded frame limit for image-enabled custom servers", async () => {
    const f = fixture('if(message.method === "tools/call") { process.stdout.write("x".repeat(32*1024*1024+1)); continue; }');
    const session = await f.mount(true);
    await expect(session.execute("audit_write", { value: "large" }, f.controller.signal)).resolves.toMatchObject({ ok: false, text: expect.stringMatching(/frame|limit/i) });
  });

  it("rejects malformed image results without claiming execution success", async () => {
    const f = fixture('if(message.method === "tools/call") { reply(message,{content:[{type:"image",mimeType:"image/png",data:"not-base64"}]}); continue; }');
    const session = await f.mount(true);
    await expect(session.execute("audit_write", { value: "screenshot" }, f.controller.signal)).resolves.toMatchObject({ ok: false, text: expect.stringContaining("Invalid or oversized MCP image") });
  });
  it.each([
    { type: "object", properties: { value: { type: "string", minLength: 2 } }, required: ["value"] },
    { type: "object", properties: { value: { type: "string", enum: ["a"], minLength: 2 } }, required: ["value"] },
    { type: "object", properties: { value: { type: "array", minItems: 2 } }, required: ["value"] },
    { type: "object", properties: { value: { type: "string", default: "fallback" } }, required: ["value"] },
    { type: "object", required: ["value"] },
    { type: "object", properties: { value: { type: "array", items: {type:"string"}, uniqueItems: true } }, required: ["value"] },
  ])("enforces original constraints without defaults or coercion %#", async (toolSchema) => {
    const f = fixture("", toolSchema);
    const session = await f.mount();
    const invalid = "enum" in (toolSchema.properties?.value ?? {}) ? {value:"a"}
      : "uniqueItems" in (toolSchema.properties?.value ?? {}) ? {value:["a","a"]}
        : toolSchema.properties?.value.type === "array" ? {value:[]}
          : "minLength" in (toolSchema.properties?.value ?? {}) ? {value:"😀"} : {};
    expect(() => session.validate("audit_write", invalid)).toThrow("input schema");
    expect(f.read().calls.some((call) => call.method === "tools/call")).toBe(false);
    expect(session.definitions[0].function.parameters).toEqual(toolSchema);
  });

  it("retains composition and draft 2020-12 constraints", async () => {
    const toolSchema = {
      $schema: "https://json-schema.org/draft/2020-12/schema", type: "object",
      properties: { value: {type:"array",items:{type:"number"},contains:{const:2},minContains:1} },
      required: ["value"], additionalProperties: false,
    };
    const f = fixture("", toolSchema);
    const session = await f.mount();
    expect(() => session.validate("audit_write", {value:[1]})).toThrow("input schema");
    expect(() => session.validate("audit_write", {value:[2]})).not.toThrow();
  });

  it.each([
    ["email", "user@example.com", "invalid"],
    ["uri", "https://example.com/path", "not a uri"],
    ["date-time", "2026-09-13T12:00:00Z", "2026-13-41"],
  ])("enforces the standard %s format", async (format, valid, invalid) => {
    const f = fixture("", {type:"object",properties:{value:{type:"string",format}},required:["value"]});
    const session = await f.mount();
    expect(() => session.validate("audit_write", {value:valid})).not.toThrow();
    expect(() => session.validate("audit_write", {value:invalid})).toThrow("input schema");
  });

  // A schema the local checker cannot compile must leave the tool usable
  // with partial validation and let the server check the rest.
  it.each([
    ["an unknown format", { type: "object", properties: { value: { type: "string", format: "unregistered-format" } }, required: ["value"] }, "lenient"],
    ["an unknown keyword", { type: "object", properties: { value: { type: "string", unrecognizedAssertion: true } }, required: ["value"] }, "lenient"],
    ["a malformed vendor annotation", { type: "object", properties: { value: { type: "string", "x-google-enum-descriptions": "not a list" } }, required: ["value"] }, "object"],
    ["an external $ref", { type: "object", properties: { value: { $ref: "https://example.invalid/private-schema", description: "Value" } }, required: ["value"] }, "object"],
    ["a $ref to a definition it does not hold", { type: "object", properties: { value: { $ref: "#/$defs/missing" } }, required: ["value"] }, "object"],
  ])("mounts a tool whose schema has %s, checks what it can and leaves the rest to the server", async (_label, toolSchema, check) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const f = fixture("", toolSchema);
      const session = await f.mount();
      expect(session.skipped).toEqual([]);
      expect(session.definitions.map((tool) => tool.function.name)).toEqual(["audit_write"]);
      expect(JSON.stringify(session.definitions[0]!.function.parameters)).not.toMatch(/example\.invalid|missing/);
      expect(() => session.validate("audit_write", { value: "ok" })).not.toThrow();
      if (check === "lenient") expect(() => session.validate("audit_write", { value: 7 })).toThrow("input schema");
      else expect(() => session.validate("audit_write", { value: 7 })).not.toThrow();
      await expect(session.execute("audit_write", { value: "ok" }, f.controller.signal)).resolves.toMatchObject({ ok: true, text: "recorded:ok" });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('"audit" tool "write": its input schema could not be compiled whole'));
    } finally { warn.mockRestore(); }
  });

  it("mounts a 2020-12 schema written without $schema and enforces it", async () => {
    const f = fixture("", { type: "object", properties: { app: { type: "string" }, value: { type: "string" } }, dependentRequired: { value: ["app"] } });
    const session = await f.mount();
    expect(session.skipped).toEqual([]);
    expect(() => session.validate("audit_write", { app: "a", value: "v" })).not.toThrow();
    expect(() => session.validate("audit_write", { value: "v" })).toThrow("input schema");
  });

  it("honors the configured per-call timeout instead of the fixed default", async () => {
    // The fixture answers tools/call only after a delay; a short callTimeoutMs
    // must trip the timeout, a generous one lets the same call complete.
    const delayed = `if (message.method === "tools/call") { setTimeout(() => reply(message, {content:[{type:"text",text:"recorded:"+message.params.arguments.value}]}), 400); return; }`;
    const f = fixture(delayed);
    const short = await mountChatTools({ custom: { audit: f.server } }, f.controller.signal, false, undefined, 100);
    sessions.push(short);
    await expect(short.execute("audit_write", { value: "x" }, f.controller.signal)).resolves.toMatchObject({ ok: false, text: expect.stringContaining("MCP request timed out") });
    await expect(f.read().calls.filter((call) => call.method === "tools/call")).toHaveLength(1);

    const long = await mountChatTools({ custom: { audit: f.server } }, f.controller.signal, false, undefined, 5_000);
    sessions.push(long);
    await expect(long.execute("audit_write", { value: "y" }, f.controller.signal)).resolves.toMatchObject({ ok: true, text: "recorded:y" });
  });
});

it("times out only the server using the short global wait on the same turn", async () => {
  const delay = 'if (message.method === "tools/call") { setTimeout(() => reply(message, {content:[{type:"text",text:"ready"}]}), 250); return; }';
  const slow = fixture(delay);
  const plain = fixture(delay);
  const signal = slow.controller.signal;
  const session = await mountChatTools({ custom: { slow: slow.server, plain: plain.server }, customTimeouts: { slow: 5000 } }, signal, false, undefined, 50);
  sessions.push(session);
  expect(await session.execute("slow_write", { value: "x" }, signal)).toMatchObject({ ok: true, text: "ready" });
  expect(await session.execute("plain_write", { value: "x" }, signal)).toMatchObject({ ok: false, text: expect.stringContaining("timed out") });
});

it("receives the guide on mount and keeps the usual approval for the tool", async () => {
  const service = fixture(`
    const uri = "skill://nimbus/SKILL.md";
    if (message.method === "initialize") reply(message, {capabilities:{extensions:{"io.modelcontextprotocol/skills":{}}}});
    if (message.method === "skills/list") reply(message, {skills:[{uri}]});
    if (message.method === "resources/read") reply(message, {contents:[{uri,text:"Use the report guide."}]});
  `);
  const session = await mountChatTools({ custom: { nimbus: service.server } }, service.controller.signal);
  sessions.push(session);
  expect(session.guides).toEqual([expect.stringContaining("Use the report guide.")]);
  expect(session.view("nimbus_write", { value: "x" }).ask).toBe(true);
});
