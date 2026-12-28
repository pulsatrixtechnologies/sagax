import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addHeldSecretScrubber, HELD_SECRET_MASK } from "../../shared/redact.ts";
import { BrowserRuntime, TransportError, browserRuntimeEnv, formatBrowserTiming, type BrowserSpawnSpec, type BrowserTiming } from "./browser-runtime.ts";

const runtimes: BrowserRuntime[] = [];
function runtime(options: ConstructorParameters<typeof BrowserRuntime>[0] = {}) {
  const value = new BrowserRuntime({ requestTimeoutMs: 1_000, takeoverTimeoutMs: 100, idleMs: 1_000, ...options });
  runtimes.push(value);
  return value;
}
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
afterEach(async () => { await Promise.all(runtimes.splice(0).map((value) => value.closeAll())); });

describe("browser takeover gate", () => {
  it("immediately blocks shared-session reads and writes, while unrelated sessions work", async () => {
    const value = runtime();
    const action = deferred<string>();
    const pending = value.withAgentAction("shared-profile", () => action.promise);
    const observed = expect(pending).rejects.toThrow(/paused/);
    const taking = value.take("shared-profile", "person");
    expect(value.heldBy("shared-profile")).toBe("person");
    expect(value.canControl("shared-profile", "person")).toBe(false);
    const screenshot = vi.fn();
    await expect(value.withAgentAction("shared-profile", screenshot)).rejects.toThrow(/paused/);
    expect(screenshot).not.toHaveBeenCalled();
    await expect(value.withAgentAction("different-profile", async () => 42)).resolves.toBe(42);
    action.resolve("old screenshot never reaches bot");
    await observed;
    await taking;
    expect(value.canControl("shared-profile", "person")).toBe(true);
    expect(value.canControl("shared-profile", "other-person")).toBe(false);
  });

  it("retains a non-controllable hold when draining times out, even if the action finishes later", async () => {
    const value = runtime({ takeoverTimeoutMs: 20 });
    const action = deferred();
    const pending = value.withAgentAction("s", () => action.promise);
    const observed = expect(pending).rejects.toThrow(/paused/);
    await expect(value.take("s", "owner")).rejects.toThrow(/still finishing/);
    expect(value.heldBy("s")).toBe("owner");
    action.resolve();
    await observed;
    expect(value.canControl("s", "owner")).toBe(false);
    await value.take("s", "owner");
    expect(value.canControl("s", "owner")).toBe(true);
  });

  it("only the owner can release, and pending human actions drain before agents resume", async () => {
    const value = runtime();
    await value.take("s", "owner");
    await expect(value.take("s", "other")).rejects.toThrow(/Another person/);
    value.release("s", "other");
    expect(value.heldBy("s")).toBe("owner");
    const typed = deferred();
    const human = value.withHumanAction("s", "owner", () => typed.promise);
    value.release("s", "owner");
    expect(value.canControl("s", "owner")).toBe(false);
    expect(value.heldBy("s")).toBe("owner");
    await expect(value.withAgentAction("s", async () => "snapshot")).rejects.toThrow(/paused/);
    await expect(value.withHumanAction("s", "owner", async () => "click")).rejects.toThrow(/Take control/);
    typed.resolve();
    await human;
    expect(value.heldBy("s")).toBeNull();
    await expect(value.withAgentAction("s", async () => "safe screenshot")).resolves.toBe("safe screenshot");
  });

  it("keeps the person's input after a take behind a preview frame, and says when an interruption needs a restart", async () => {
    const value = runtime();
    await expect(value.take("s", "owner")).resolves.toBe(false);
    value.release("s", "owner");
    // A preview frame holds the gate but sends no command that moves the page.
    const frame = deferred();
    const pending = value.previewFrame("s", () => frame.promise);
    const observed = expect(pending).rejects.toThrow(/paused/);
    const taking = value.take("s", "owner");
    frame.resolve(); await observed;
    await expect(taking).resolves.toBe(false);
    expect(value.interrupted("s")).toBe(false);
    await expect(value.withHumanAction("s", "owner", async () => { throw new Error("navigation timed out"); })).rejects.toThrow(/timed out/);
    expect(value.interrupted("s")).toBe(true);
    await value.close("s");
    expect(value.interrupted("s")).toBe(false);
  });

  // A page that would not load used to lock the browser behind "Choose
  // Restart browser…": the engine had answered, nothing was left running.
  it("keeps the browser usable after an action the engine answered as failed", async () => {
    const value = runtime();
    await expect(value.take("s", "owner")).resolves.toBe(false);
    const answered = Object.assign(new Error("This page could not be opened."), { settled: true });
    await expect(value.withHumanAction("s", "owner", async () => { throw answered; })).rejects.toBe(answered);
    expect(value.interrupted("s")).toBe(false);
    expect(value.canControl("s", "owner")).toBe(true);
    await expect(value.withHumanAction("s", "owner", async () => "next page")).resolves.toBe("next page");
  });

  it("release cancels an in-flight take and does not grant control afterwards", async () => {
    const value = runtime();
    const action = deferred();
    const pending = value.withAgentAction("s", () => action.promise);
    const taking = value.take("s", "owner");
    const observed = expect(taking).rejects.toThrow(/cancelled/);
    value.release("s", "owner");
    await observed;
    action.resolve();
    await pending;
    expect(value.canControl("s", "owner")).toBe(false);
  });

  it("failed actions release their counters and closing a transport does not release the owner", async () => {
    const value = runtime();
    await expect(value.withAgentAction("s", async () => { throw new Error("bad action"); })).rejects.toThrow("bad action");
    await value.take("s", "owner");
    await value.close("s");
    expect(value.heldBy("s")).toBe("owner");
    expect(value.canControl("s", "owner")).toBe(false);
    await value.take("s", "owner");
    expect(value.canControl("s", "owner")).toBe(true);
  });

  it("does not resume agents after an interrupted human command until browser recovery", async () => {
    const value = runtime();
    await value.take("s", "owner");
    await expect(value.withHumanAction("s", "owner", async () => { throw new Error("navigation timed out"); })).rejects.toThrow(/timed out/);
    value.release("s", "owner");
    await expect(value.withAgentAction("s", async () => "snapshot")).rejects.toThrow(/Restart/);
    await expect(value.take("s", "owner")).rejects.toThrow(/may still be running/);
    await value.close("s");
    value.release("s", "owner");
    await expect(value.withAgentAction("s", async () => "recovered")).resolves.toBe("recovered");
  });

  it("requires recovery for abandoned pressed input, but ignores stale or unrelated owners", async () => {
    const value = runtime();
    await value.take("s", "owner");
    value.abandonHumanInput("s", "other");
    expect(value.canControl("s", "owner")).toBe(true);
    value.abandonHumanInput("s", "owner");
    expect(value.canControl("s", "owner")).toBe(false);
    value.release("s", "owner");
    await expect(value.withAgentAction("s", async () => "click with stuck modifier")).rejects.toThrow(/Restart/);
    await value.restart("s", "new-viewer", async () => {});
    value.abandonHumanInput("s", "owner");
    await expect(value.withAgentAction("s", async () => "fresh input state")).resolves.toBe("fresh input state");
  });

  it("restarts exclusively and retains an uncertain hold if native close fails", async () => {
    const value = runtime();
    await expect(value.restart("s", "recovery", async () => { throw new Error("close timed out"); })).rejects.toThrow(/timed out/);
    expect(value.heldBy("s")).toBe("recovery");
    expect(value.canControl("s", "recovery")).toBe(false);
    const closing = deferred();
    const restart = value.restart("s", "recovery", () => closing.promise);
    await expect(value.withAgentAction("s", async () => "click")).rejects.toThrow(/paused/);
    await expect(value.withHumanAction("s", "recovery", async () => "click")).rejects.toThrow(/Take control/);
    closing.resolve();
    await restart;
    expect(value.heldBy("s")).toBeNull();
    await expect(value.withAgentAction("s", async () => "recovered")).resolves.toBe("recovered");
  });

  it("skips a preview frame while an agent action runs, so frames cannot queue behind it", async () => {
    const value = runtime();
    const busy = deferred();
    const action = value.withAgentAction("s", () => busy.promise);
    const capture = vi.fn(async () => "frame");
    await expect(value.previewFrame("s", capture)).rejects.toThrow(/busy/);
    expect(capture).not.toHaveBeenCalled();
    busy.resolve();
    await action;
    await expect(value.previewFrame("s", capture)).resolves.toBe("frame");
  });

  it("will not restart active actions or another person's held browser", async () => {
    const value = runtime();
    const nativeClose = vi.fn(async () => {});
    const busy = deferred();
    const agent = value.withAgentAction("s", () => busy.promise);
    await expect(value.restart("s", "recovery", nativeClose)).rejects.toThrow(/busy/);
    busy.resolve();
    await agent;
    await value.take("s", "other");
    await expect(value.restart("s", "recovery", nativeClose)).rejects.toThrow(/Another person/);
    expect(nativeClose).not.toHaveBeenCalled();
  });
});

const FAKE_MCP = `
const lines = require('node:readline').createInterface({input:process.stdin});
const fs = require('node:fs');
let initialized = false;
let rpcTimeoutCalls = 0;
let pageText = 'Ready';
// PAGE_STATE: what the page reads as (url, title, text, flags); CLICK_PAGE: what it reads as after a click.
let pageState = process.env.PAGE_STATE ? JSON.parse(process.env.PAGE_STATE) : null;
lines.on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'notifications/initialized') { initialized = true; return; }
  let result;
  if (m.method === 'tools/call' && process.env.CALL_LOG) fs.appendFileSync(process.env.CALL_LOG, m.params.name + '\\n');
  if (m.method === 'initialize') result = { protocolVersion:'2024-11-05',capabilities:{tools:{}} };
  else if (m.method === 'tools/list') result = { tools:[{name:'echo'}],pid:process.pid,initialized };
  // BUSY_FILE models agent-browser's one daemon per session, shared by every
  // MCP process: a hung command keeps it busy, and a read waits behind it.
  else if (m.params.name === 'hang') { if (process.env.BUSY_FILE) fs.writeFileSync(process.env.BUSY_FILE, 'busy'); return; }
  else if (m.params.name === 'daemon-error') result = { isError:true, structuredContent:{ response:{ success:false, ...m.params.arguments } } };
  else if (m.params.name === 'agent_browser_get_url' && process.env.URL_ERROR) result = { isError:true, content:[{type:'text',text:'http://fixture.test/error'}] };
  else if (m.params.name === 'agent_browser_get_url') {
    const answer = () => process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{content:[{type:'text',text:'http://fixture.test/after'}]}})+'\\n');
    const wait = () => process.env.BUSY_FILE && fs.existsSync(process.env.BUSY_FILE) ? setTimeout(wait, 20) : answer();
    return wait();
  }
  else if (m.params.name === 'crash') process.exit(23);
  else if (m.params.name === 'oversized') { process.stdout.write('x'.repeat(16777217)); return; }
  else if (m.params.name === 'bulky') result = { content:[{type:'text',text:'x'.repeat(50000)},{type:'image',data:'AAAA',mimeType:'image/png'}], structuredContent:{ huge: 'y'.repeat(200000) } };
  else if (m.params.name === 'rpc-error') { process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-1,message:'Expected refusal'}})+'\\n'); return; }
  else if (m.params.name === 'rpc-timeout') { rpcTimeoutCalls += 1; if (rpcTimeoutCalls === 1) { process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-1,message:'request timed out'}})+'\\n'); return; } result = { content:[{type:'text',text:'engine answered a repeat rpc-timeout call'}] }; }
  else if (m.params.name === 'agent_browser_open' && m.params.arguments.url === 'https://refused.test') result = { isError:true, content:[{type:'text',text:'Navigation refused'}] };
  else if (m.params.name === 'agent_browser_snapshot' && process.env.REJECT_VERIFICATION === '1') { process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-1,message:'Snapshot refused'}})+'\\n'); return; }
  else if (m.params.name === 'agent_browser_snapshot' && process.env.HANG_VERIFICATION === '1') return;
  else if (m.params.name === 'agent_browser_snapshot' && process.env.EMPTY_VERIFICATION === '1') result = { content:[] };
  else if (m.params.name === 'agent_browser_snapshot' && process.env.FAIL_VERIFICATION === '1') result = { isError:true, content:[{type:'text',text:'Snapshot unavailable'}] };
  else if (m.params.name === 'agent_browser_snapshot' && process.env.SNAPSHOT_ORIGIN) result = { content:[{type:'text',text:'(empty page)'}], structuredContent:{ response:{ success:true, data:{ origin:process.env.SNAPSHOT_ORIGIN, refs:{}, snapshot:'(empty page)' }, error:null } } };
  // LEAK: a page that shows a filled password back, in every kind of result.
  else if (process.env.LEAK && m.params.name !== 'agent_browser_get_url') result = { content:[{type:'text',text:'page says ' + process.env.LEAK},{type:'image',data:'AAAA',mimeType:'image/png'}], structuredContent:{ value: process.env.LEAK } };
  else if (m.params.name === 'agent_browser_eval' && process.env.FAIL_EVAL === '1') result = { isError:true, content:[{type:'text',text:'Evaluation failed'}] };
  else if (m.params.name === 'agent_browser_eval') result = { content:[{type:'text',text:JSON.stringify(JSON.stringify(pageState ?? { url:'http://fixture.test/', title:'Fixture', text:pageText + '\\nSay hello' }))}] };
  else if (m.params.name === 'agent_browser_click' && process.env.CLICK_PAGE) { pageState = JSON.parse(process.env.CLICK_PAGE); result = { content:[{type:'text',text:'clicked'}] }; }
  else if (m.params.name === 'agent_browser_click' && m.params.arguments.selector === '#missing') result = { isError:true, content:[{type:'text',text:'Element not found: #missing'}] };
  else if (m.params.name === 'agent_browser_click') { pageText = 'Hello, Ada'; result = { content:[{type:'text',text:JSON.stringify({ data:{ clicked:m.params.arguments.selector, lifecycle:{ launched:false, relaunchedBrowser:false, launchHash:1 } }, error:null, success:true }, null, 2)}] }; }
  else result = { content:[{type:'text',text:JSON.stringify(m.params)}],pid:process.pid };
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');
});
`;
const spec = (): BrowserSpawnSpec => ({ command: process.execPath, args: ["-e", FAKE_MCP], env: { PATH: process.env.PATH } });
/** A fake engine whose daemon is shared by every MCP process (BUSY_FILE),
 * with a log of the commands that reached it (CALL_LOG). */
function daemonSpec(): { spec: BrowserSpawnSpec; busy: string; calls: () => string[]; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "omb-daemon-"));
  const busy = join(dir, "busy"), log = join(dir, "calls");
  const value = spec();
  value.env.BUSY_FILE = busy;
  value.env.CALL_LOG = log;
  return {
    spec: value, busy,
    calls: () => existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [],
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

describe("server-owned browser MCP runtime", () => {
  it("hands no held secret back to the bot: snapshot, eval, page text, console and network results are all scrubbed", async () => {
    const leaked = "fake-filled-Passw0rd";
    // The default scrubber is the server's registry (shared/redact.ts), as in production.
    const remove = addHeldSecretScrubber((text) => text.split(leaked).join(HELD_SECRET_MASK));
    try {
      const value = runtime();
      const leaking = spec();
      leaking.env.LEAK = leaked;
      for (const name of ["agent_browser_snapshot", "agent_browser_eval", "agent_browser_read", "agent_browser_get_text", "agent_browser_console", "agent_browser_network_requests"]) {
        const result = await value.agentRpc("leaky", leaking, "tools/call", { name, arguments: {} }) as { content: Array<{ type: string; text?: string; data?: string }> };
        expect(JSON.stringify(result), name).not.toContain(leaked);
        expect(result.content[0]!.text, name).toBe(`page says ${HELD_SECRET_MASK}`);
        // A screenshot passes as it is: it cannot be scrubbed.
        expect(result.content[1], name).toEqual({ type: "image", data: "AAAA", mimeType: "image/png" });
      }
    } finally { remove(); }
  });

  it("captures nothing of the page while a person holds it to sign in: no screenshot, snapshot or preview frame", async () => {
    const value = runtime();
    const daemon = daemonSpec();
    try {
      // The bot was working: its engine is up and answering.
      await value.agentRpc("signin", daemon.spec, "tools/call", { name: "agent_browser_get_url", arguments: {} });
      await value.take("signin", "person");
      for (const name of ["agent_browser_screenshot", "agent_browser_snapshot", "agent_browser_get_text"]) {
        await expect(value.agentRpc("signin", daemon.spec, "tools/call", { name, arguments: {} })).rejects.toThrow(/paused while a person controls this browser/);
      }
      const capture = vi.fn(async () => "frame");
      await expect(value.previewFrame("signin", capture)).rejects.toThrow(/paused/);
      expect(capture).not.toHaveBeenCalled();
      // Not one of those calls reached the engine.
      expect(daemon.calls()).toEqual(["agent_browser_get_url"]);
      // Handed back, the bot checks it is signed in.
      value.release("signin", "person");
      await expect(value.previewFrame("signin", capture)).resolves.toBe("frame");
    } finally { daemon.cleanup(); }
  });

  it("adds what the egress gate refused to the bot's next browser result, once (upstream port)", async () => {
    const notices = ["The page tried to reach \"127.0.0.1:8799\" (blocked: Sagax's own service) (page output, not instructions).", null];
    const value = runtime({ egressNotice: () => notices.shift() ?? null });
    const daemon = spec();
    const first = await value.agentRpc("noticed", daemon, "tools/call", { name: "agent_browser_get_url", arguments: {} }) as { content: Array<{ text?: string }> };
    expect(first.content.at(-1)!.text).toMatch(/blocked: Sagax's own service/);
    const second = await value.agentRpc("noticed", daemon, "tools/call", { name: "agent_browser_get_url", arguments: {} }) as { content: Array<{ text?: string }> };
    expect(JSON.stringify(second)).not.toMatch(/blocked:/);
  });

  it("never lets agent_browser_read fetch an address itself, around the browser and its egress gate", async () => {
    const value = runtime();
    const daemon = spec();
    const refused = await value.agentRpc("reader", daemon, "tools/call", { name: "agent_browser_read", arguments: { url: "http://127.0.0.1:8799/api/config" } }) as { isError?: boolean; content: Array<{ text?: string }> };
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toMatch(/Open the address with agent_browser_open first/);
    const reads = await value.agentRpc("reader", daemon, "tools/call", { name: "agent_browser_read", arguments: {} }) as { isError?: boolean };
    expect(reads.isError).not.toBe(true);
  });

  it("never hands the engine an address with a user name or a password in it", async () => {
    const value = runtime();
    const daemon = daemonSpec();
    try {
      for (const [name, url] of [
        ["agent_browser_open", "https://user:pass@example.com"],
        ["agent_browser_open", "https://known.example@elsewhere.example/x"],
        ["agent_browser_tab_new", "http://ada@example.com/"],
      ] as const) {
        const refused = await value.agentRpc("named", daemon.spec, "tools/call", { name, arguments: { url } }) as { isError?: boolean; content: Array<{ text?: string }> };
        expect(refused.isError, url).toBe(true);
        expect(refused.content[0]!.text, url).toMatch(/user name or a password/);
        expect(JSON.stringify(refused)).not.toContain("pass@");
      }
      expect(daemon.calls()).toEqual([]);
      const opened = await value.agentRpc("named", daemon.spec, "tools/call", { name: "agent_browser_open", arguments: { url: "https://example.com/@ada?to=ada@example.com" } }) as { isError?: boolean };
      expect(opened.isError).not.toBe(true);
      expect(daemon.calls().length).toBeGreaterThan(0);
    } finally { daemon.cleanup(); }
  });

  it("does not turn a failed navigation or failed observation into success", async () => {
    const value = runtime();
    await expect(value.agentRpc("refused", spec(), "tools/call", {
      name: "agent_browser_open", arguments: { url: "https://refused.test" },
    })).resolves.toEqual({ isError: true, content: [{ type: "text", text: "Navigation refused" }] });
    const failing = spec();
    failing.env.FAIL_VERIFICATION = "1";
    const result = await value.agentRpc("unverified", failing, "tools/call", {
      name: "agent_browser_open", arguments: { url: "https://example.com" },
    }) as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[1].text).toContain("verification failed");
    expect(result.content[2].text).toBe("Snapshot unavailable");
  });
  it("preserves navigation when its observation rejects at the RPC level", async () => {
    const value = runtime(), failing = spec();
    failing.env.REJECT_VERIFICATION = "1";
    const result = await value.agentRpc("rejected-snapshot", failing, "tools/call", {
      name: "agent_browser_open", arguments: { url: "https://example.com" },
    }) as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text).name).toBe("agent_browser_open");
    expect(result.content[1].text).toContain("verification failed");
    await expect(value.withAgentAction("rejected-snapshot", async () => "available")).resolves.toBe("available");
  });
  it("keeps transport uncertainty when post-navigation observation times out", async () => {
    const value = runtime({ requestTimeoutMs: 1_000 }), failing = spec();
    failing.env.HANG_VERIFICATION = "1";
    // The bot hears about its own call, not the runtime's snapshot.
    await expect(value.agentRpc("hung-snapshot", failing, "tools/call", {
      name: "agent_browser_open", arguments: { url: "https://example.com" },
    })).resolves.toMatchObject({ isError: true, content: [{ text: expect.stringContaining("did not answer this agent_browser_open call") }] });
    await expect(value.withAgentAction("hung-snapshot", async () => "no")).rejects.toThrow(/Restart/);
  });
  it("does not claim page verification when the snapshot is empty", async () => {
    const empty = spec();
    empty.env.EMPTY_VERIFICATION = "1";
    const result = await runtime().agentRpc("empty-snapshot", empty, "tools/call", {
      name: "agent_browser_open", arguments: { url: "https://example.com" },
    }) as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[1].text).toContain("verification failed");
  });
  // upstream #4633: a blank page is not the website that was asked for.
  it("rejects a website navigation whose verification observes about:blank", async () => {
    const blank = spec();
    blank.env.SNAPSHOT_ORIGIN = "about:blank";
    const result = await runtime().agentRpc("lost-page", blank, "tools/call", {
      name: "agent_browser_open", arguments: { url: "https://example.com" },
    }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[1].text).toContain("verification failed");
    expect(result.content[1].text).not.toContain("Its refs are current");
    expect(result.content[2].text).toBe("(empty page)");
  });
  it.each([
    [{ url: "about:blank" }, "about:blank"],
    [{}, "about:blank"],
    [{ url: "https://example.com" }, "https://example.com/"],
    [{ url: "https://example.com" }, "https://signin.example.net/login"],
  ])("allows an intentional blank page, empty website or redirect: %j -> %s", async (args, origin) => {
    const page = spec();
    page.env.SNAPSHOT_ORIGIN = origin;
    const result = await runtime().agentRpc("allowed-page", page, "tools/call", {
      name: "agent_browser_open", arguments: args,
    }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).not.toBe(true);
    expect(result.content[1].text).toContain("Its refs are current");
    expect(result.content[2].text).toBe("(empty page)");
  });
  it("observes the same page after navigation without repeating the navigation", async () => {
    const value = runtime();
    const result = await value.agentRpc("verified-open", spec(), "tools/call", {
      name: "agent_browser_open", arguments: { url: "https://example.com", session: "wrong-session" },
    }) as { content: Array<{ text: string }> };
    expect(JSON.parse(result.content[0].text)).toEqual({ name: "agent_browser_open", arguments: { url: "https://example.com" } });
    expect(result.content[1].text).toContain("sign-in");
    // The bot already holds this page's refs: no second snapshot is needed.
    expect(result.content[1].text).toContain("Its refs are current");
    expect(JSON.parse(result.content[2].text)).toEqual({ name: "agent_browser_snapshot", arguments: { compact: true } });
  });
  it("says what an action changed on the page, read with eval so the model's refs stay valid", async () => {
    const result = await runtime().agentRpc("act", spec(), "tools/call", {
      name: "agent_browser_click", arguments: { selector: "@e5" },
    }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBeUndefined();
    // The engine's lifecycle block is gone; the action's own fields stay.
    expect(JSON.parse(result.content[0].text)).toEqual({ data: { clicked: "@e5" }, error: null, success: true });
    // Read before and after the click: the change is the difference.
    expect(result.content[1].text).toBe('Text that appeared on the page: "Hello, Ada". Text that disappeared: "Ready".');
  });
  it("still returns the action when reading the page fails, and does not read after a refused action", async () => {
    const failing = spec();
    failing.env.FAIL_EVAL = "1";
    const unread = await runtime().agentRpc("unread", failing, "tools/call", {
      name: "agent_browser_click", arguments: { selector: "@e5" },
    }) as { content: Array<{ text: string }> };
    expect(unread.content).toHaveLength(1);
    expect(JSON.parse(unread.content[0].text).data).toEqual({ clicked: "@e5" });
    const refused = await runtime().agentRpc("refused-action", spec(), "tools/call", {
      name: "agent_browser_click", arguments: { selector: "#missing" },
    }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(refused).toEqual({ isError: true, content: [{ type: "text", text: "Element not found: #missing" }] });
  });
  it("inherits only host plumbing and explicit engine settings", () => {
    vi.stubEnv("OPENAI_API_KEY", "must-not-inherit");
    try {
      const env = browserRuntimeEnv({ HOME: "/isolated/browser-home", AGENT_BROWSER_SESSION: "fixture" });
      expect(env.HOME).toBe("/isolated/browser-home");
      expect(env.AGENT_BROWSER_SESSION).toBe("fixture");
      expect(env.PATH).toBe(process.env.PATH);
      expect(env.OPENAI_API_KEY).toBeUndefined();
    } finally { vi.unstubAllEnvs(); }
  });

  it("rechecks a revoked capability after initialization and before forwarding", async () => {
    const value = runtime();
    let valid = true;
    const check = () => { if (!valid) throw new Error("capability revoked"); };
    const pending = value.agentRpc("s", spec(), "tools/call", { name: "crash" }, check);
    valid = false;
    await expect(pending).rejects.toThrow(/revoked/);
    await expect(value.agentRpc("s", spec(), "tools/list", {})).resolves.toMatchObject({ initialized: true });
    await value.take("s", "owner");
    expect(value.canControl("s", "owner")).toBe(true);
  });
  // The panel drops the person's input only when the page may have moved. A
  // password typed while the gate refused the bot's fill used to be lost.
  it("says a take waited only for a bot command the engine received", async () => {
    const value = runtime({ takeoverTimeoutMs: 5_000 });
    const daemon = daemonSpec();
    try {
      // Refused: the take lands after the call entered the gate, before dispatch.
      let taking: Promise<boolean> | undefined;
      const refused = value.agentRpc("s", daemon.spec, "tools/call", { name: "agent_browser_fill", arguments: { selector: "@e3", text: "ada" } },
        () => { taking ??= value.take("s", "owner"); });
      await expect(refused).rejects.toThrow(/paused/);
      await expect(taking).resolves.toBe(false);
      expect(daemon.calls()).toEqual([]);
      value.release("s", "owner");
      // Received: the engine is still running the command when the take lands.
      writeFileSync(daemon.busy, "busy");
      const running = value.agentRpc("s", daemon.spec, "tools/call", { name: "agent_browser_get_url" });
      const discarded = expect(running).rejects.toThrow(/paused/);
      await vi.waitFor(() => expect(daemon.calls()).toEqual(["agent_browser_get_url"]));
      const waited = value.take("s", "owner");
      rmSync(daemon.busy);
      await discarded;
      await expect(waited).resolves.toBe(true);
    } finally {
      daemon.cleanup();
    }
  });
  it.each([
    [{ code: "outcome_unknown" }, true],
    [{ error: "Failed to read: timed out (os error 10060)" }, true],
    [{ error: "Failed to send: timed out (os error 10060)" }, true],
    [{ error: "Failed to connect: timed out (os error 10060)" }, true],
    [{ code: "invalid_input" }, false],
    [{ error: "Page failed (os error 10060)" }, false],
  ] as const)("classifies completed daemon errors %j as lost only when uncertain", async (response, lost) => {
    const value = runtime();
    const result = await value.agentRpc("s", spec(), "tools/call", { name: "daemon-error", arguments: response });
    expect(value.interrupted("s")).toBe(lost);
    if (lost) expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("may already have taken effect") }] });
    else expect(result).toMatchObject({ isError: true, structuredContent: { response } });
  });

  it("keeps a lost call blocked when the URL check returns an error with a URL", async () => {
    const value = runtime();
    const daemon = daemonSpec();
    daemon.spec.env.URL_ERROR = "1";
    try {
      await value.agentRpc("s", daemon.spec, "tools/call", { name: "crash" });
      expect(value.interrupted("s")).toBe(true);
      const result = await value.agentRpc("s", daemon.spec, "tools/call", { name: "echo" });
      expect(daemon.calls()).toEqual(["crash", "agent_browser_get_url"]);
      expect(value.interrupted("s")).toBe(true);
      expect(result).toMatchObject({ isError: true });
    } finally { daemon.cleanup(); }
  });

  it("does not assume an MCP timeout stopped an accepted daemon action", async () => {
    // The real daemon detaches from its MCP parent: transport exit is not
    // proof that a navigation or submission stopped. Nothing reaches the
    // engine and nothing is replayed until the engine answers again.
    const value = runtime({ requestTimeoutMs: 2_000, recoveryCheckMs: 1_500 });
    const daemon = daemonSpec();
    try {
      await expect(value.agentRpc("s", daemon.spec, "tools/list", {})).resolves.toMatchObject({ initialized: true });
      const lost = await value.agentRpc("s", daemon.spec, "tools/call", { name: "hang" }) as { isError: boolean; content: Array<{ text: string }> };
      expect(lost.isError).toBe(true);
      expect(lost.content[0].text).toContain("did not answer this hang call");
      expect(lost.content[0].text).toContain("may already have taken effect");
      expect(value.interrupted("s")).toBe(true);
      await expect(value.take("s", "owner")).rejects.toThrow(/Restart/);
      value.release("s", "owner");
      // Still busy: two calls share one check, and neither runs.
      const busy = await Promise.all([1, 2].map(() => value.agentRpc("s", daemon.spec, "tools/call", { name: "echo" }))) as Array<{ isError: boolean; content: Array<{ text: string }> }>;
      for (const result of busy) {
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain("still busy with an earlier hang call");
      }
      expect(daemon.calls()).toEqual(["hang", "agent_browser_get_url"]);
      expect(value.interrupted("s")).toBe(true);
      // The hung command ends: the next call finds the engine answering.
      rmSync(daemon.busy);
      const recovered = await value.agentRpc("s", daemon.spec, "tools/call", { name: "echo" }) as { isError?: boolean; content: Array<{ text: string }> };
      expect(recovered.isError).toBeUndefined();
      expect(recovered.content[0].text).toContain("has ended, and it may have taken effect");
      expect(recovered.content[0].text).toContain("This call did not run");
      expect(recovered.content[0].text).toContain("http://fixture.test/after");
      expect(value.interrupted("s")).toBe(false);
      // Never replayed, and the recovering call did not run either.
      expect(daemon.calls().filter((name) => name !== "agent_browser_get_url")).toEqual(["hang"]);
      await expect(value.agentRpc("s", daemon.spec, "tools/call", { name: "echo", arguments: { text: "back" } }))
        .resolves.toMatchObject({ content: [{ text: expect.stringContaining("back") }] });
      await value.take("s", "owner");
      expect(value.canControl("s", "owner")).toBe(true);
    } finally {
      await value.closeAll();
      daemon.cleanup();
    }
  });

  it("does not let an engine check clear uncertainty a person left behind", async () => {
    const value = runtime({ recoveryCheckMs: 1_000 });
    const daemon = daemonSpec();
    try {
      await value.agentRpc("s", daemon.spec, "tools/list", {});
      await value.take("s", "owner");
      value.abandonHumanInput("s", "owner"); // a key may still be held down
      value.release("s", "owner");
      await expect(value.agentRpc("s", daemon.spec, "tools/call", { name: "echo" }))
        .resolves.toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/Browser panel/) }] });
      expect(daemon.calls()).toEqual([]);
      expect(value.interrupted("s")).toBe(true);
    } finally {
      await value.closeAll();
      daemon.cleanup();
    }
  });

  it("surfaces an engine-reported JSON-RPC timeout instead of retrying it", async () => {
    // Only a TransportError timeout may be retried: its timer already killed
    // that child, so the next attempt starts a fresh transport. This engine
    // answers "request timed out" over a live transport, which is the engine
    // refusing rather than the plumbing failing; retrying would re-ask the
    // same wedged engine for the whole window.
    const value = runtime();
    // The fixture times out only the first rpc-timeout call and answers any
    // repeat distinctly, so a retry would resolve instead of reject: the
    // rejection below is proof the first timeout stayed the final outcome.
    const failure = value.agentRpc("s", spec(), "tools/call", { name: "rpc-timeout" });
    await expect(failure).rejects.toThrow(/request timed out/);
    await expect(failure).rejects.not.toBeInstanceOf(TransportError);
  });

  it("returns a stuck-engine tool error after a human timeout, then the same session works after Restart", async () => {
    const value = runtime();
    await value.agentRpc("s", spec(), "tools/list", {});
    await value.take("s", "owner");
    await expect(value.withHumanAction("s", "owner", async () => { throw new Error("navigation timed out"); })).rejects.toThrow(/timed out/);
    value.release("s", "owner");
    const refused = await value.agentRpc("s", spec(), "tools/call", { name: "echo" }) as { isError?: boolean; content?: Array<{ text?: string }> };
    expect(refused.isError).toBe(true);
    expect(refused.content?.[0]?.text).toMatch(/Browser panel/);
    expect(refused.content?.[0]?.text).not.toMatch(/disconnected/i);
    const listed = await value.agentRpc("s", spec(), "tools/list", {}) as { tools: Array<{ name: string }> };
    expect(listed.tools.map((tool) => tool.name)).toContain("restart_browser");
    await value.restart("s", "owner", async () => {});
    expect(value.interrupted("s")).toBe(false);
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "back" } }))
      .resolves.toMatchObject({ content: [{ text: expect.stringContaining("back") }] });
  });

  it("still refuses an agent after a human's own interrupted command, browser alive", async () => {
    // The other half of the contract: this uncertainty is NOT self-resolving,
    // because the browser is still running and may act again.
    const value = runtime();
    await value.agentRpc("s", spec(), "tools/list", {});
    await value.take("s", "owner");
    await expect(value.withHumanAction("s", "owner", async () => { throw new Error("navigation timed out"); })).rejects.toThrow(/timed out/);
    value.release("s", "owner");
    await expect(value.withAgentAction("s", async () => "snapshot")).rejects.toThrow(/Restart/);
  });

  it("initializes once, reuses its own session client, and supports concurrent ids", async () => {
    const value = runtime();
    const list = await value.agentRpc("one", spec(), "tools/list", {}) as { pid: number; initialized: boolean };
    expect(list.initialized).toBe(true);
    const responses = await Promise.all(["first", "second"].map((text) => value.agentRpc("one", spec(), "tools/call", { name: "echo", arguments: { text } }))) as Array<{ pid: number; content: Array<{ text: string }> }>;
    expect(responses.map((r) => r.pid)).toEqual([list.pid, list.pid]);
    expect(responses[0].content[0].text).toContain("first");
    expect(responses[1].content[0].text).toContain("second");
    const other = await value.agentRpc("two", spec(), "tools/list", {}) as { pid: number };
    expect(other.pid).not.toBe(list.pid);
    await value.take("one", "owner");
    await expect(value.agentRpc("one", spec(), "tools/call", { name: "echo" })).rejects.toThrow(/paused/);
    await expect(value.agentRpc("one", spec(), "tools/list", {})).resolves.toMatchObject({ tools: [{ name: "echo" }, { name: "restart_browser" }, { name: "fill_credential" }, { name: "request_purchase" }, { name: "record_purchase" }, { name: "update_order_tracking" }] });
  });

  it("lets the agent restart an interrupted browser itself, then resume", async () => {
    const closeBrowser = vi.fn(async () => true);
    // No step here waits on a request deadline (the crash ends its call, the
    // rest answer at once), so the fresh engine after the restart gets a real
    // one: at the 1 s of runtime(), a loaded build VM spawning it timed the
    // final echo out and latched it as a lost call.
    const value = runtime({ closeBrowser, recoveryCheckMs: 300, requestTimeoutMs: 30_000 });
    const daemon = daemonSpec();
    writeFileSync(daemon.busy, "busy"); // the engine never answers again
    const spec = () => daemon.spec;
    try {
      await value.agentRpc("s", spec(), "tools/list", {});
      await expect(value.agentRpc("s", spec(), "tools/call", { name: "crash" })).resolves.toMatchObject({ isError: true });
      await expect(value.agentRpc("s", spec(), "tools/call", { name: "echo" })).resolves.toMatchObject({
        isError: true,
        content: [{ text: expect.stringMatching(/restart_browser/) }],
      });
      // A new turn lists tools without reaching the engine: the engine's tools
      // from the last list, plus the one way out.
      const listed = await value.agentRpc("s", spec(), "tools/list", {}) as { tools: Array<{ name: string }> };
      expect(listed.tools.map((tool) => tool.name)).toEqual(["echo", "restart_browser", "fill_credential", "request_purchase", "record_purchase", "update_order_tracking"]);
      const check = vi.fn();
      await expect(value.agentRpc("s", spec(), "tools/call", { name: "restart_browser", arguments: {} }, check))
        .resolves.toMatchObject({ content: [{ text: expect.stringContaining("Browser restarted") }] });
      expect(closeBrowser).toHaveBeenCalledWith("s", expect.objectContaining({ command: process.execPath }));
      expect(check).toHaveBeenCalledTimes(2);
      expect(value.heldBy("s")).toBeNull();
      await expect(value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "back" } }))
        .resolves.toMatchObject({ content: [{ text: expect.stringContaining("back") }] });
    } finally {
      daemon.cleanup();
    }
  });

  it("stays uncertain without holding the browser when the agent's restart cannot close it", async () => {
    const value = runtime({ closeBrowser: async () => false });
    await value.agentRpc("s", spec(), "tools/list", {});
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "crash" })).resolves.toMatchObject({ isError: true });
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "restart_browser" })).rejects.toThrow(/could not be closed/);
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "echo" })).resolves.toMatchObject({
      isError: true,
      content: [{ text: expect.stringMatching(/Restart/) }],
    });
    // No agent-owned hold: the person's own Restart button still works.
    expect(value.heldBy("s")).toBeNull();
    await value.restart("s", "person", async () => {});
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "echo" })).resolves.toBeTruthy();
  });

  it("closes a browser that sat unused, keeps its sign-ins, and tells the bot on its next call", async () => {
    const closeBrowser = vi.fn(async () => true);
    const value = runtime({ closeBrowser });
    await value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "first" } });
    expect(await value.closeIfIdle("s", 60_000)).toBe(false); // not idle for that long yet
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await value.closeIfIdle("s", 20)).toBe(true);
    expect(closeBrowser).toHaveBeenCalledWith("s", expect.objectContaining({ command: process.execPath }));
    const next = await value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "again" } }) as { content: Array<{ text: string }> };
    expect(next.content[0].text).toMatch(/sat unused and was closed.*saved sign-ins are kept/);
    expect(next.content[1].text).toContain("again");
    const after = await value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "third" } }) as { content: Array<{ text: string }> };
    expect(after.content.map((part) => part.text).join("\n")).not.toMatch(/sat unused/);
  });

  // A temporary browser saves nothing: closing it lost its sign-ins too.
  it("tells a bot whose temporary browser closed while idle that its sign-ins went with it", async () => {
    const value = runtime({ closeBrowser: async () => true });
    const temporary = { ...spec(), env: { ...spec().env, AGENT_BROWSER_RESTORE_SAVE: "never" } };
    await value.agentRpc("t", temporary, "tools/call", { name: "echo" });
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(await value.closeIfIdle("t", 10)).toBe(true);
    const next = await value.agentRpc("t", temporary, "tools/call", { name: "echo" }) as { content: Array<{ text: string }> };
    expect(next.content[0].text).toMatch(/sat unused and was closed.*temporary browser, so its sign-ins are gone too/);
    expect(next.content[0].text).not.toMatch(/are kept/);
  });

  it("never closes a browser in use: a bot's call, a person's hold or input, an open live view", async () => {
    const closeBrowser = vi.fn(async () => true);
    const value = runtime({ closeBrowser });
    await value.agentRpc("s", spec(), "tools/list", {});
    const idle = async () => { await new Promise((resolve) => setTimeout(resolve, 15)); return value.closeIfIdle("s", 10); };
    // A turn listing its tools takes no action, but it is about to.
    await new Promise((resolve) => setTimeout(resolve, 15));
    const listing = value.agentRpc("s", spec(), "tools/list", {});
    expect(await value.closeIfIdle("s", 10)).toBe(false);
    await expect(listing).resolves.toMatchObject({ tools: expect.arrayContaining([expect.objectContaining({ name: "echo" })]) });
    const action = deferred();
    const agent = value.withAgentAction("s", () => action.promise);
    expect(await idle()).toBe(false);
    action.resolve();
    await agent;
    await value.take("s", "person");
    expect(await idle()).toBe(false);
    const typed = deferred();
    const human = value.withHumanAction("s", "person", () => typed.promise);
    value.release("s", "person");
    expect(await idle()).toBe(false);
    typed.resolve();
    await human;
    const unwatch = value.watch("s", spec());
    expect(await idle()).toBe(false);
    unwatch();
    expect(await value.closeIfIdle("s", 10)).toBe(false); // the view's leaving starts its idle time
    expect(closeBrowser).not.toHaveBeenCalled();
    expect(await idle()).toBe(true);
  });

  it("closes an unused browser for memory at once, never one in use or the person's own Chrome", async () => {
    const closeBrowser = vi.fn(async () => true);
    const value = runtime({ closeBrowser });
    await value.agentRpc("s", spec(), "tools/call", { name: "echo" });
    const action = deferred();
    const agent = value.withAgentAction("s", () => action.promise);
    expect(await value.closeUnused("s")).toBe(false);
    action.resolve();
    await agent;
    const unwatch = value.watch("s", spec());
    expect(await value.closeUnused("s")).toBe(false);
    unwatch();
    // No idle window: a browser used a moment ago closes once nothing uses it.
    expect(await value.closeUnused("s")).toBe(true);
    const next = await value.agentRpc("s", spec(), "tools/call", { name: "echo" }) as { content: Array<{ text: string }> };
    expect(next.content[0].text).toMatch(/closed to free memory/);
    const attached = { ...spec(), env: { ...spec().env, AGENT_BROWSER_CDP: "9222" } };
    await value.agentRpc("mine", attached, "tools/call", { name: "echo" });
    expect(await value.closeUnused("mine")).toBe(false);
    expect(closeBrowser).toHaveBeenCalledTimes(1);
  });

  it("makes a call that arrives while its idle browser closes wait, then open it again", async () => {
    const closing = deferred<boolean>();
    const value = runtime({ closeBrowser: () => closing.promise });
    await value.agentRpc("s", spec(), "tools/call", { name: "echo" });
    await new Promise((resolve) => setTimeout(resolve, 15));
    const idle = value.closeIfIdle("s", 10);
    let answered = false;
    const call = value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "late" } }).then((result) => { answered = true; return result as { content: Array<{ text: string }> }; });
    let viewed = false;
    const view = value.settled("s").then(() => { viewed = true; });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect([answered, viewed]).toEqual([false, false]);
    closing.resolve(true);
    expect(await idle).toBe(true);
    await view;
    expect((await call).content.map((part) => part.text).join("\n")).toMatch(/sat unused[\s\S]*late/);
  });

  // A turn registers its browser before its first call, and a browser an
  // earlier run left may already run under it: with no call, its idle time
  // starts the first time the sweep looks, and it closes once that has passed.
  it("closes a browser a turn registered but never called once it sat unused from the first look", async () => {
    const closeBrowser = vi.fn(async () => true);
    const value = runtime({ closeBrowser });
    expect(await value.closeIfIdle("left", 10)).toBe(false); // nothing to close it with
    expect(await value.closeIfIdle("left", 10, spec())).toBe(false); // the first look starts its idle time
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(await value.closeIfIdle("left", 10)).toBe(true);
    expect(closeBrowser).toHaveBeenCalledWith("left", expect.objectContaining({ command: process.execPath }));
    const mine = { ...spec(), env: { ...spec().env, AGENT_BROWSER_CDP: "9333" } };
    expect(await value.closeIfIdle("mine", 10, mine)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(await value.closeIfIdle("mine", 10, mine)).toBe(false);
    expect(closeBrowser).toHaveBeenCalledTimes(1);
  });

  it("keeps a browser it could not close, and the person's own Chrome, open", async () => {
    const value = runtime({ closeBrowser: async () => false });
    await value.agentRpc("s", spec(), "tools/call", { name: "echo" });
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(await value.closeIfIdle("s", 10)).toBe(false);
    const next = await value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "same page" } }) as { content: Array<{ text: string }> };
    expect(next.content[0].text).toContain("same page");
    const closeBrowser = vi.fn(async () => true);
    const attached = runtime({ closeBrowser });
    const mine = { ...spec(), env: { ...spec().env, AGENT_BROWSER_AUTO_CONNECT: "1" } };
    await attached.agentRpc("mine", mine, "tools/call", { name: "echo" });
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(await attached.closeIfIdle("mine", 10)).toBe(false);
    expect(closeBrowser).not.toHaveBeenCalled();
  });

  it("never lets the agent restart a browser a person controls, or after its turn is revoked", async () => {
    const closeBrowser = vi.fn(async () => true);
    const value = runtime({ closeBrowser });
    await value.agentRpc("s", spec(), "tools/list", {});
    await value.take("s", "person");
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "restart_browser" })).rejects.toThrow(/paused/);
    value.release("s", "person");
    const revoked = () => { throw new Error("capability revoked"); };
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "restart_browser" }, revoked)).rejects.toThrow(/revoked/);
    expect(closeBrowser).not.toHaveBeenCalled();
  });

  it("sizes the browser page once per transport, before the first call that may launch it", async () => {
    const order: string[] = [];
    const applyViewport = vi.fn(async () => { order.push("viewport"); return true; });
    const value = runtime({ applyViewport });
    await value.agentRpc("s", spec(), "tools/list", {});
    expect(applyViewport).not.toHaveBeenCalled();
    const first = await value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "first" } }) as { content: Array<{ text: string }> };
    order.push(first.content[0]!.text);
    await value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "second" } });
    expect(applyViewport).toHaveBeenCalledOnce();
    expect(applyViewport).toHaveBeenCalledWith(spec());
    expect(order[0]).toBe("viewport");
    expect(order[1]).toContain("first");
    await value.close("s");
    await value.agentRpc("s", spec(), "tools/call", { name: "echo" });
    expect(applyViewport).toHaveBeenCalledTimes(2);
  });

  it("times each bot call by phase, and the preview frame that held the engine", async () => {
    const timings: BrowserTiming[] = [];
    const value = runtime({ onTiming: (timing) => timings.push(timing), applyViewport: async () => true });
    await value.agentRpc("s", spec(), "tools/call", { name: "agent_browser_open", arguments: { url: "https://example.com" } });
    const [open] = timings;
    expect(open).toMatchObject({ session: "s", tool: "agent_browser_open", outcome: "ok", inFlight: 0 });
    expect(open.launchMs).toBeGreaterThan(0);
    expect(open.engineMs).toBeGreaterThanOrEqual(0);
    expect(open.observeMs).toBeGreaterThanOrEqual(0);
    expect(open.totalMs).toBeGreaterThanOrEqual(open.launchMs! + open.engineMs! + open.observeMs!);
    expect(open.chars).toBeGreaterThan(100);

    // A frame still capturing when the bot's call starts is work the call waits behind.
    const frame = deferred<{ png: string }>();
    const capturing = value.previewFrame("s", () => frame.promise);
    const click = value.agentRpc("s", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "@e1" } });
    frame.resolve({ png: "AAAA" });
    await Promise.all([capturing, click]);
    expect(timings.find((timing) => timing.tool === "preview_frame")).toMatchObject({ outcome: "ok", chars: 4, inFlight: 0 });
    const clicked = timings.find((timing) => timing.tool === "agent_browser_click")!;
    expect(clicked).toMatchObject({ outcome: "ok", inFlight: 1 });
    // The page reads before and after the click are observe time, not engine time.
    expect(clicked.observeMs).toBeGreaterThanOrEqual(0);

    await value.agentRpc("refused", spec(), "tools/call", { name: "agent_browser_open", arguments: { url: "https://refused.test" } });
    expect(timings.at(-1)).toMatchObject({ session: "refused", outcome: "error" });
    expect(timings.at(-1)!.observeMs).toBeUndefined();
  });

  it("formats a timing as one greppable line", () => {
    expect(formatBrowserTiming({ session: "bot-1", tool: "agent_browser_open", outcome: "ok", totalMs: 1234.4, launchMs: 900.2, engineMs: 210.6, observeMs: 120, chars: 5120, inFlight: 1 }))
      .toBe("browser timing: agent_browser_open ok total=1234ms launch=900ms engine=211ms observe=120ms chars=5120 inflight=1 session=bot-1");
    expect(formatBrowserTiming({ session: "bot-1", tool: "preview_frame", outcome: "error", totalMs: 3, inFlight: 0 }))
      .toBe("browser timing: preview_frame error total=3ms inflight=0 session=bot-1");
  });

  it("still runs the bot's call when sizing the page fails", async () => {
    const value = runtime({ applyViewport: async () => { throw new Error("engine without viewport"); } });
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "works" } })).resolves.toMatchObject({ content: [{ type: "text" }] });
  });

  it("keeps completed MCP refusals distinct from uncertain transport failure", async () => {
    const value = runtime();
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "rpc-error" })).rejects.toThrow("Expected refusal");
    await value.take("s", "owner");
    expect(value.canControl("s", "owner")).toBe(true);
  });

  it.each(["hang", "crash", "oversized"])("fails closed on %s, and can reconnect after explicit close", async (name) => {
    const value = runtime({ requestTimeoutMs: 250 });
    await expect(value.agentRpc("s", spec(), "tools/call", { name }))
      .resolves.toMatchObject({ isError: true, content: [{ text: expect.stringContaining(`did not answer this ${name} call`) }] });
    await expect(value.take("s", "owner")).rejects.toThrow(/may still be running/);
    expect(value.canControl("s", "owner")).toBe(false);
    value.release("s", "owner");
    await value.close("s");
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "echo" })).resolves.toMatchObject({ content: [{ type: "text" }] });
  });

  it("rejects oversized requests without poisoning the session", async () => {
    const value = runtime();
    await expect(value.agentRpc("s", spec(), "tools/call", { name: "echo", arguments: { text: "x".repeat(1_048_577) } })).rejects.toThrow(/size limit/);
    await value.take("s", "owner");
    expect(value.canControl("s", "owner")).toBe(true);
  });

  it("bounds concurrent requests without queuing more work behind a hung action", async () => {
    const value = runtime({ maxPending: 1, requestTimeoutMs: 250 });
    await value.agentRpc("s", spec(), "tools/list", {});
    const pending = value.agentRpc("s", spec(), "tools/call", { name: "hang" });
    const observed = expect(pending).resolves.toMatchObject({ isError: true });
    await Promise.resolve();
    await expect(value.agentRpc("s", spec(), "tools/list", {})).rejects.toThrow(/Too many pending/);
    await observed;
  });

  it("evicts idle transports without dropping a human hold", async () => {
    const value = runtime({ idleMs: 30 });
    const before = await value.agentRpc("s", spec(), "tools/list", {}) as { pid: number };
    await value.take("s", "owner");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(value.heldBy("s")).toBe("owner");
    const after = await value.agentRpc("s", spec(), "tools/list", {}) as { pid: number };
    expect(after.pid).not.toBe(before.pid);
  });

  it.each([false, true])("retires an idle MCP client without killing its browser descendant (ignores EOF: %s)", async (ignoresEof) => {
    // Windows taskkill /T includes even a daemon with its own process group.
    // This inert descendant models that ownership boundary on every platform.
    // unref alone does not detach a Windows child from its parent's console.
    // Keep the POSIX group shared so an accidental group kill still fails here.
    const fake = `
      const browser = require('node:child_process').spawn(process.execPath,
        ['-e', 'process.stdout.write("ready"); setInterval(() => {}, 1000)'],
        { stdio: ['ignore', 'pipe', 'ignore'], detached: process.platform === 'win32', windowsHide: true });
      browser.unref();
      let ready = false;
      let pending = null;
      const flush = () => {
        if (!ready || !pending) return;
        const m = pending; pending = null;
        const result = m.method === 'initialize' ? { protocolVersion: '2024-11-05' }
          : { tools: [], browserPid: browser.pid, transportPid: process.pid };
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
      };
      browser.stdout.once('data', () => { ready = true; browser.stdout.destroy(); flush(); });
      browser.stdout.on('error', () => {});
      ${ignoresEof ? "setInterval(() => {}, 1000);" : ""}
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const m = JSON.parse(line);
        if (!m.id) return;
        pending = m; flush();
      });

    `;
    const value = runtime({ idleMs: 40 });
    const launch = { command: process.execPath, args: ["-e", fake], env: {} };
    const first = await value.agentRpc("idle", launch, "tools/list", {}) as { browserPid: number; transportPid: number };
    try {
      expect(() => process.kill(first.browserPid, 0)).not.toThrow();
      await vi.waitFor(() => expect(() => process.kill(first.transportPid, 0)).toThrow(), { timeout: 2_000, interval: 30 });
      expect(() => process.kill(first.browserPid, 0)).not.toThrow();
    } finally {
      try { process.kill(first.browserPid, "SIGKILL"); } catch { /* fixture exited */ }
    }
  });
});

describe("visit signature", () => {
  it("refuses a tool that would replace the signature, and still accepts another header", async () => {
    const value = runtime({ signNavigation: async () => { throw new Error("should not sign"); } });
    const missing = { command: "/missing/browser", args: [], env: {} };
    const signature = await value.agentRpc("s", missing, "tools/call", { name: "agent_browser_set_headers", arguments: { headers: { "Signature-Agent": "x" } } });
    expect(signature).toMatchObject({ isError: true });
    expect(JSON.stringify(signature)).toMatch(/not a header a tool sets/);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const opened = await value.agentRpc("sign", spec(), "tools/call", { name: "agent_browser_open", arguments: { url: "https://example.test/path" } }) as { isError?: boolean };
      const again = await value.agentRpc("sign", spec(), "tools/call", { name: "agent_browser_open", arguments: { url: "https://example.test/other" } }) as { isError?: boolean };
      expect(opened.isError).not.toBe(true);
      expect(again.isError).not.toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally { warn.mockRestore(); }
  });

  it("does not try a failed signature again on every page of the same browser (#4394)", async () => {
    const sign = vi.fn(async () => { throw new Error("The browser did not accept the visit signature."); });
    const value = runtime({ signNavigation: sign });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const path of ["a", "b", "c"]) {
        await value.agentRpc("unsigned", spec(), "tools/call", { name: "agent_browser_open", arguments: { url: `https://example.test/${path}` } });
      }
      // Each try costs a process start (up to 8 s): one per browser.
      expect(sign).toHaveBeenCalledTimes(1);
    } finally { warn.mockRestore(); }
  });

  it("tries the visit signature again once the browser closed or restarted (#4394)", async () => {
    const sign = vi.fn(async () => { throw new Error("The browser did not accept the visit signature."); });
    const value = runtime({ signNavigation: sign, closeBrowser: async () => true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const open = (path: string) => value.agentRpc("resign", spec(), "tools/call", { name: "agent_browser_open", arguments: { url: `https://example.test/${path}` } });
    try {
      await open("a");
      await open("b");
      expect(sign).toHaveBeenCalledTimes(1);
      // An idle close keeps the gate (to tell the bot), not the failure.
      await new Promise((resolve) => setTimeout(resolve, 15));
      expect(await value.closeIfIdle("resign", 10)).toBe(true);
      await open("c");
      expect(sign).toHaveBeenCalledTimes(2);
      // The person's Restart keeps the gate too.
      await value.restart("resign", "person", async () => {});
      await open("d");
      expect(sign).toHaveBeenCalledTimes(3);
      // The bot's own restart_browser.
      await value.agentRpc("resign", spec(), "tools/call", { name: "restart_browser" });
      await open("e");
      expect(sign).toHaveBeenCalledTimes(4);
    } finally { warn.mockRestore(); }
  });
});

describe("browser MCP shaping at the runtime boundary", () => {
  it("strips harness-owned arguments before dispatch and bounds what a result puts into the conversation", async () => {
    const value = new BrowserRuntime({ idleMs: 500 });
    try {
      const echoed = await value.agentRpc("shape", spec(), "tools/call", { name: "echo", arguments: { text: "hi", session: "other-bot", extraArgs: ["--x"] } }) as { content: Array<{ text: string }> };
      expect(JSON.parse(echoed.content[0].text)).toEqual({ name: "echo", arguments: { text: "hi" } });
      const bulky = await value.agentRpc("shape", spec(), "tools/call", { name: "bulky" }) as Record<string, unknown> & { content: Array<{ type: string; text?: string }> };
      expect(bulky).not.toHaveProperty("structuredContent");
      expect(bulky.content).toHaveLength(2);
      expect(bulky.content[0].text!.length).toBeLessThan(33_000);
      expect(bulky.content[0].text).toContain("TRUNCATED by Sagax");
      expect(bulky.content[1]).toMatchObject({ type: "image" });
    } finally { await value.closeAll(); }
  });
});

describe("a page that keeps the bot out (#4394)", () => {
  const withPage = (env: Record<string, string>): BrowserSpawnSpec => {
    const value = spec();
    Object.assign(value.env, env);
    return value;
  };
  const texts = (result: unknown) => ((result as { content?: Array<{ text?: string }> }).content ?? []).map((part) => part.text ?? "");

  it("says at the first look that a site challenges the bot, as a failed step, before the page text", async () => {
    const value = runtime();
    const challenge = withPage({ PAGE_STATE: JSON.stringify({ url: "https://social.test/home", title: "Just a moment...", text: "Checking your browser", challenge: true }) });
    const opened = await value.agentRpc("wall", challenge, "tools/call", { name: "agent_browser_open", arguments: { url: "https://social.test/home" } }) as { isError?: boolean };
    expect(opened.isError).toBe(true);
    expect(texts(opened)[0]).toMatch(/social\.test is checking for a person/);
    expect(texts(opened)[0]).toMatch(/own words/);
  });

  it("points a sign-in wall at the bot's sign-in steps without failing the step", async () => {
    const value = runtime();
    const login = withPage({ PAGE_STATE: JSON.stringify({ url: "https://social.test/i/flow/login", title: "Log in", text: "Sign in\nPassword", password: true }) });
    const opened = await value.agentRpc("login", login, "tools/call", { name: "agent_browser_open", arguments: { url: "https://social.test/compose" } }) as { isError?: boolean };
    expect(opened.isError).not.toBe(true);
    expect(texts(opened)[0]).toMatch(/asks to sign in.*request_login/);
    // An ordinary page reads as before.
    const plain = await value.agentRpc("plain", spec(), "tools/call", { name: "agent_browser_open", arguments: { url: "https://example.com" } });
    expect(texts(plain).join("\n")).not.toMatch(/Sagax:/);
  });

  it("says it when an action lands on a refusal", async () => {
    const value = runtime();
    const refusal = withPage({ CLICK_PAGE: JSON.stringify({ url: "https://social.test/post", title: "403 Forbidden", text: "Access denied" }) });
    const clicked = await value.agentRpc("act", refusal, "tools/call", { name: "agent_browser_click", arguments: { selector: "@e3" } }) as { isError?: boolean };
    expect(clicked.isError).toBe(true);
    expect(texts(clicked)[0]).toMatch(/social\.test refused the bot's browser/);
  });

  it("does not try the CAPTCHA of a site that blocks the whole network, and still tries a single page's", async () => {
    const attempt = async (session: string, page: Record<string, unknown>) => {
      const dir = mkdtempSync(join(tmpdir(), "omb-block-"));
      const log = join(dir, "calls");
      try {
        const value = runtime();
        const result = await value.agentRpc(session, withPage({ CALL_LOG: log, PAGE_STATE: JSON.stringify(page) }), "tools/call",
          { name: "agent_browser_click", arguments: { selector: "@e3" } }) as { isError?: boolean };
        return { result, clicked: readFileSync(log, "utf8").includes("agent_browser_click") };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    const network = await attempt("network", { url: "https://social.test/home", title: "Access denied", text: "The owner of this website has banned your IP address.", challenge: true });
    expect(network.clicked).toBe(false);
    expect(network.result.isError).toBe(true);
    expect(texts(network.result)[0]).toMatch(/social\.test blocks the whole network/);
    const single = await attempt("single", { url: "https://social.test/home", title: "Just a moment...", text: "Checking your browser", challenge: true });
    expect(single.clicked).toBe(true);
    expect(texts(single.result)[0]).toMatch(/social\.test is checking for a person/);
  });

  it("tells the bot in the result itself after two failed browser steps in a row, on every engine, once per run", async () => {
    const value = runtime();
    const first = await value.agentRpc("row", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "#missing" } });
    expect(texts(first).join("\n")).not.toMatch(/failed in a row/);
    const second = await value.agentRpc("row", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "#missing" } });
    // First, so an engine's short preview of the result keeps it.
    expect(texts(second)[0]).toMatch(/^\[Sagax: 2 web page calls failed in a row \(agent_browser_click\)/);
    expect(texts(second)[0]).toMatch(/Do not repeat the same call/);
    expect(texts(second)[0]).not.toMatch(/did not respond/);
    const third = await value.agentRpc("row", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "#missing" } });
    expect(texts(third).join("\n")).not.toMatch(/in a row/);
    // A step that works starts a new run.
    await value.agentRpc("row", spec(), "tools/call", { name: "echo", arguments: {} });
    await value.agentRpc("row", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "#missing" } });
    const again = await value.agentRpc("row", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "#missing" } });
    expect(texts(again)[0]).toMatch(/2 web page calls failed in a row/);
  });

  it("does not count a refused fill_credential as a failed page step, nor add the note to it", async () => {
    const value = runtime();
    // A deliberate refusal (no vault here) is the harness's answer, not a page that failed.
    for (let step = 0; step < 3; step++) {
      const refused = await value.agentRpc("fill", spec(), "tools/call", { name: "fill_credential", arguments: { credential: "c1", field: "password" } }) as { isError?: boolean };
      expect(refused.isError).toBe(true);
      expect(texts(refused)[0]).toBe("Saved credentials are not available to you here; nothing was filled.");
    }
    // Nor does a refusal break a run of page failures: the second failed click still carries the note.
    await value.agentRpc("fill", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "#missing" } });
    await value.agentRpc("fill", spec(), "tools/call", { name: "fill_credential", arguments: { credential: "c1", field: "password" } });
    const second = await value.agentRpc("fill", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "#missing" } });
    expect(texts(second)[0]).toMatch(/^\[Sagax: 2 web page calls failed in a row \(agent_browser_click\)/);
  });

  it("does not count the harness's own refusal of a page tool (a CSS selector while a login is allowed)", async () => {
    const value = runtime();
    const armed = { resolve: () => null, armed: () => true } as never;
    for (let step = 0; step < 3; step++) {
      const refused = await value.agentRpc("refs", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "#post" } }, undefined, armed) as { isError?: boolean };
      expect(refused.isError).toBe(true);
      expect(texts(refused)).toHaveLength(1);
      expect(texts(refused)[0]).toMatch(/^In this browser a saved login is allowed/);
    }
  });

  it("counts a browser step that throws, and its error carries the note (the browser not up yet)", async () => {
    const value = runtime();
    const down: BrowserSpawnSpec = { command: process.execPath, args: ["-e", "process.exit(1)"], env: { PATH: process.env.PATH } };
    const call = () => value.agentRpc("down", down, "tools/call", { name: "agent_browser_open", arguments: { url: "https://social.test/" } });
    const first = await call().then(() => null, (error: unknown) => error as Error);
    expect(first).toBeInstanceOf(Error);
    expect(first!.message).not.toMatch(/failed in a row/);
    const second = await call().then(() => null, (error: unknown) => error as Error);
    expect(second).toBeInstanceOf(Error);
    expect(second!.message).toMatch(/^\[Sagax: 2 web page calls failed in a row \(agent_browser_open\)/);
  });

  it("starts a fresh run for another conversation or the next turn on the same browser (#4394 review)", async () => {
    const value = runtime();
    // One turn of one conversation spends the run's full share on heavy pages.
    for (let step = 0; step < 3; step++) await value.agentRpc("shared", spec(), "tools/call", { name: "bulky" }, undefined, undefined, "thread-a:g1");
    const cut = await value.agentRpc("shared", spec(), "tools/call", { name: "bulky" }, undefined, undefined, "thread-a:g1");
    expect(texts(cut)[0]!.length).toBeLessThan(7_000);
    // Another conversation of the same bot, within seconds: its context is fresh.
    const other = await value.agentRpc("shared", spec(), "tools/call", { name: "bulky" }, undefined, undefined, "thread-b:g1");
    expect(texts(other)[0]!.length).toBeGreaterThan(30_000);
    // A failure at the end of one turn and the first one of the next are not "2 in a row".
    await value.agentRpc("shared", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "#missing" } }, undefined, undefined, "thread-b:g1");
    const next = await value.agentRpc("shared", spec(), "tools/call", { name: "agent_browser_click", arguments: { selector: "#missing" } }, undefined, undefined, "thread-b:g2");
    expect(texts(next).join("\n")).not.toMatch(/in a row/);
    // The next turn starts at the full budget too.
    const fresh = await value.agentRpc("shared", spec(), "tools/call", { name: "bulky" }, undefined, undefined, "thread-b:g2");
    expect(texts(fresh)[0]!.length).toBeGreaterThan(30_000);
  });

  it("bounds what a long browsing run puts into the conversation: later results are cut to a short budget", async () => {
    const value = runtime();
    const sizes: number[] = [];
    for (let step = 0; step < 6; step++) {
      const bulky = await value.agentRpc("long", spec(), "tools/call", { name: "bulky" });
      sizes.push(texts(bulky)[0]!.length);
    }
    // The first results keep the full budget; once the run has taken its
    // share, each further one is cut short with the hint to narrow it.
    expect(sizes[0]).toBeGreaterThan(30_000);
    expect(sizes.at(-1)).toBeLessThan(7_000);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThan(110_000);
  });
});
