// Rare agents tools wait for tool search on Claude Code (2026-10-19 perf
// parity): the proxy marks them `_meta["anthropic/alwaysLoad"] = false` only
// when the Claude driver asks (SAGAX_DEFER_RARE_TOOLS=1). Every other engine
// gets the catalog exactly as before (#1374: find_tool and use_tool only on
// request, on a compact prompt).
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { childEnv } from "../testing/omb-env.ts";
import { waitForExit } from "../testing/cleanup.ts";
import { availableTools, catalogProfileFromEnv, COMPACT_CORE_AGENT_TOOL_NAMES, DEFERRED_AGENT_TOOL_NAMES, knownUseFromEnv, withCompactNativeDeferral, withDeferredRareTools } from "./agents-catalog.ts";
import { mergeByAction } from "./agents-merged.ts";
import { MERGED_AGENT_TOOLS } from "../../shared/merged-agent-tools.ts";

const PROXY = join(dirname(fileURLToPath(import.meta.url)), "agents-proxy.ts");
const EVERYTHING = {
  SAGAX_BOT_ID: "bot-a", SAGAX_CHIEF_OF_STAFF: "1", SAGAX_AGENT_API: "1", SAGAX_CLAIMS: "1", SAGAX_PERSPICAX_TOOLS: "1",
  SAGAX_SKILL_AUTHORING_ENABLED: "1", SAGAX_SHARED_COMPUTERS_ENABLED: "1", SAGAX_VOICE_NOTES: "1", SAGAX_MEETINGS: "1",
  SAGAX_ROUTE_MESSAGES: "1", SAGAX_SINGLE_STREAM: "1", SAGAX_GROUP_MEMORY: "1", SAGAX_MEMORY_ENABLED: "1",
  SAGAX_PHONE_TOOLS: "location,status,health_read,health_write",
};

/** The tools a listing offers, a merged family read as the tools it runs: a family
 * splits where its members are deferred unlike each other (agents-merged.ts). */
const offeredNames = (tools: ReadonlyArray<{ name: string; inputSchema?: unknown }>): string[] => tools.flatMap((tool) =>
  Object.hasOwn(MERGED_AGENT_TOOLS, tool.name) ? (tool.inputSchema as { properties: { tool: { enum: string[] } } }).properties.tool.enum : [tool.name]);

/** The tools at the heart of a chat turn: never behind a search step. */
const ALWAYS_LOADED = [
  "list_bots", "ask_bot", "coordinate_bots", "send_to_bot", "route_message", "list_room_targets",
  "delegate_bot", "check_delegation", "wait_delegation",
  "react_to_message", "show_widget", "update_widget", "check_widget", "attach_file", "select_computer", "request_credential",
  "memory_update", "memory_log", "session_search", "tool_result_read", "answer_approval", "act",
  // #1989: every bot that owns a routine can list and check/run without ToolSearch
  "list_routines", "run_routine",
  // #2954: an edit on an attached photo calls make_image at once, never after a search
  "make_image",
];

async function listTools(env: Record<string, string>): Promise<Array<{ name: string; _meta?: Record<string, unknown> }>> {
  const child = spawn(process.execPath, [PROXY], { env: { ...childEnv(), SAGAX_HARNESS_URL: "http://127.0.0.1:9", SAGAX_COMMS_TOKEN: "t", ...env, SAGAX_CATALOG_BRIDGE: "0" }, stdio: ["pipe", "pipe", "inherit"] });
  try {
    const reply = await new Promise<any>((resolve, reject) => {
      let buf = "";
      child.stdout!.on("data", (chunk) => {
        buf += chunk;
        const line = buf.split("\n").slice(0, -1).find((entry) => entry.includes('"id":7'));
        if (line) resolve(JSON.parse(line));
      });
      child.on("error", reject);
      child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }) + "\n");
    });
    return reply.result.tools;
  } finally {
    child.stdin!.end();
    await waitForExit(child, { signal: "SIGTERM" });
  }
}

describe("deferred rare agents tools", () => {
  it("names only real tools and never a core chat tool", () => {
    const every = new Set([
      ...availableTools(catalogProfileFromEnv(EVERYTHING)).map((tool) => tool.name),
      ...availableTools(catalogProfileFromEnv({ ...EVERYTHING, SAGAX_ROOM_TURN: "1", SAGAX_OWN_THREAD_CREATION: "1" })).map((tool) => tool.name),
    ]);
    for (const name of DEFERRED_AGENT_TOOL_NAMES) expect(every, name).toContain(name);
    for (const name of ALWAYS_LOADED) expect(DEFERRED_AGENT_TOOL_NAMES.has(name), name).toBe(false);
  });

  it("marks the rare tools and leaves every tool's own fields unchanged", () => {
    const tools = availableTools(catalogProfileFromEnv(EVERYTHING));
    const marked = withDeferredRareTools(tools, { coordinating: false });
    expect(marked.map(({ _meta, ...tool }) => tool)).toEqual(tools);
    for (const tool of marked) {
      expect(tool._meta?.["anthropic/alwaysLoad"]).toBe(DEFERRED_AGENT_TOOL_NAMES.has(tool.name) ? false : undefined);
    }
  });

  it("defers start_thread only in a coordinating turn, and keeps a tool's own _meta", () => {
    const start = { name: "start_thread", _meta: { "x/keep": 1 } };
    expect(withDeferredRareTools([start], { coordinating: false })[0]).toEqual(start);
    expect(withDeferredRareTools([start], { coordinating: true })[0]!._meta).toEqual({ "x/keep": 1, "anthropic/alwaysLoad": false });
  });

  it("serves the marker only when the Claude driver asks for it", async () => {
    const plain = await listTools(EVERYTHING);
    expect(plain.some((tool) => tool._meta !== undefined)).toBe(false);
    const claude = await listTools({ ...EVERYTHING, SAGAX_DEFER_RARE_TOOLS: "1" });
    expect(claude.map((tool) => tool.name)).toEqual(plain.map((tool) => tool.name));
    expect(claude.find((tool) => tool.name === "propose_routine")?._meta).toEqual({ "anthropic/alwaysLoad": false });
    expect(claude.find((tool) => tool.name === "coordinate_bots" || tool.name === "ask_bot")?._meta).toBeUndefined();
  }, 30_000);

  // #1989: tool availability rules per bot — list/run stay always loaded so a
  // Claude turn (deferred rare tools + merged families) still offers them by
  // name; propose stays deferred behind ToolSearch.
  it("keeps list_routines and run_routine always loaded for every bot (#1989)", async () => {
    const claude = await listTools({ ...EVERYTHING, SAGAX_DEFER_RARE_TOOLS: "1", SAGAX_MERGED_TOOLS: "1" });
    const names = claude.map((tool) => tool.name);
    expect(names).toContain("list_routines");
    expect(names).toContain("run_routine");
    expect(names).toContain("routines");
    expect(claude.find((tool) => tool.name === "list_routines")?._meta?.["anthropic/alwaysLoad"]).toBeUndefined();
    expect(claude.find((tool) => tool.name === "run_routine")?._meta?.["anthropic/alwaysLoad"]).toBeUndefined();
    expect(claude.find((tool) => tool.name === "routines")?._meta).toEqual({ "anthropic/alwaysLoad": false });
    expect(claude.find((tool) => tool.name === "list_routines" || tool.name === "run_routine")).toBeDefined();
  }, 30_000);

  // #1997: what a Claude call carries up front is the loaded part of this
  // listing, sent on every request of every conversation. A ceiling per
  // profile (measured 2026-11-05: direct 28 tools / 31,780 B, everything
  // 64 / 64,051 B) so a new always-loaded tool is a choice, not a drift; a
  // rare one goes in DEFERRED_AGENT_TOOL_NAMES. The listing is byte-stable
  // between two processes, which a prompt cache needs.
  it("keeps the loaded part of a Claude listing under its budget, byte-stable (#1997)", async () => {
    const DIRECT = { SAGAX_BOT_ID: "bot-a", SAGAX_CHIEF_OF_STAFF: "1", SAGAX_SKILL_AUTHORING_ENABLED: "1", SAGAX_SHARED_COMPUTERS_ENABLED: "1", SAGAX_VOICE_NOTES: "1" };
    const budgets = [
      // 2026-11-08 (#2954): +1.5 KB for make_image, always loaded so an image edit is one call.
      // 2026-11-19 (#4910): +0.3 KB for the form follow-up link (when) and the per-option details of ask_choice.
      // 2026-11-19 (#4990): +0.5 KB for the facts table rows of ask_choice.
      // 2026-11-29 (#5657): +428 B so tool_result_read names its query (JMESPath)
      // before its offset: a narrow query is the cheap way back into a big
      // result. Measured at 35,692 B once its description gave up a third
      // example and its retention sentence.
      // 2026-11-29 (M-20261129-036): +282 B so select_computer carries which of a
      // person's computers the turn works on (computer: their own words, "mon Mac").
      // A person with several Sagax installs has several computers, and the bot has
      // to be told the rule where the tool is, not in a magic phrase. Measured at
      // 35,974 B with the sentence cut to one clause and the property to one line.
      // 2026-12-01 (#6066): +28 B so memory_update says supersede, not append.
      // 2026-12-08 (#6797): the ceiling holds. #6784's attach_file addition
      // (#6638) named psm1 and psd1; the bytes are recovered from the
      // description: the psm1/psd1 pair dropped, the stray "and" before the
      // last list item dropped. Goldens regenerated.
      // 2026-12-19 (#5655 via #8555): +1 tool for progress_update, always
      // loaded so the bot refreshes its durable progress registry every turn.
      // Bytes stay under: measured at 33,721 B against the 36,028 ceiling.
      { name: "direct", env: DIRECT, maxTools: 31, maxBytes: 36_028 },
      { name: "everything", env: EVERYTHING, maxTools: 66, maxBytes: 66_000 },
    ];
    for (const budget of budgets) {
      const env = { ...budget.env, SAGAX_DEFER_RARE_TOOLS: "1", SAGAX_MERGED_TOOLS: "1" };
      const [first, second] = [await listTools(env), await listTools(env)];
      expect(JSON.stringify(second), budget.name).toBe(JSON.stringify(first));
      const loaded = first!.filter((tool) => tool._meta?.["anthropic/alwaysLoad"] !== false);
      expect(loaded.length, `${budget.name}: loaded tools`).toBeLessThanOrEqual(budget.maxTools);
      expect(JSON.stringify(loaded).length, `${budget.name}: loaded bytes`).toBeLessThanOrEqual(budget.maxBytes);
      // Deferred, not removed: every tool is still served by name.
      for (const name of ["make_video", "show_html", "wait_until", "open_connector_setup"]) {
        const tool = first!.find((entry) => entry.name === name);
        if (tool) expect(tool._meta?.["anthropic/alwaysLoad"], name).toBe(false);
      }
    }
  }, 60_000);

  // [D-20261210-015] Claude Code gets the loaded part of the catalog up front and
  // nothing else: no deferred tool rides inside a loaded family tool. Every
  // other tool stays listed by name and is one ToolSearch step from a call by
  // its own name (cards, memory, pages, connectors and routines included).
  it("loads exactly the catalog's loaded part and keeps every tool one search away (D-20261210-015)", async () => {
    for (const known of [undefined, JSON.stringify({ core: "used", pinned: [] })]) {
      const env = { ...EVERYTHING, SAGAX_ROOM_TURN: "1", SAGAX_DEFER_RARE_TOOLS: "1", SAGAX_MERGED_TOOLS: "1", ...(known ? { SAGAX_DEFER_KNOWN_USE: known } : {}) };
      const profile = catalogProfileFromEnv(env);
      const decided = withDeferredRareTools(availableTools(profile), { ...profile, knownUse: knownUseFromEnv(env) });
      const listed = await listTools(env);
      const loaded = offeredNames(listed.filter((tool) => tool._meta?.["anthropic/alwaysLoad"] !== false)).sort();
      expect(loaded, String(known)).toEqual(decided.filter((tool) => tool._meta?.["anthropic/alwaysLoad"] !== false).map((tool) => tool.name).sort());
      // Nothing dropped: every catalog tool is listed by its own name or as an action of its family.
      expect(offeredNames(listed).sort()).toEqual(decided.map((tool) => tool.name).sort());
      for (const name of ["show_widget", "ask_choice", "memory_update", "memory_search", "list_routines", "run_routine", "propose_routine", "propose_page", "page_records", "connectors", "call_connector", "open_connector_setup", "session_read", "skill_manage"]) {
        expect(offeredNames(listed), name).toContain(name);
      }
    }
    // The member a loaded family used to carry is now its own deferred entry.
    const listed = await listTools({ ...EVERYTHING, SAGAX_DEFER_RARE_TOOLS: "1", SAGAX_MERGED_TOOLS: "1" });
    expect(listed.find((tool) => tool.name === "session_read")?._meta).toEqual({ "anthropic/alwaysLoad": false });
    expect(listed.find((tool) => tool.name === "session_search")?._meta).toBeUndefined();
    expect(listed.some((tool) => tool.name === "conversation_history")).toBe(false);
  }, 60_000);

  it("runs a deferred tool called by its own name, as after one ToolSearch step (D-20261210-015)", async () => {
    const env = { ...EVERYTHING, SAGAX_DEFER_RARE_TOOLS: "1", SAGAX_MERGED_TOOLS: "1" };
    const child = spawn(process.execPath, [PROXY], { env: { ...childEnv(), SAGAX_HARNESS_URL: "http://127.0.0.1:9", SAGAX_COMMS_TOKEN: "t", ...env, SAGAX_CATALOG_BRIDGE: "0" }, stdio: ["pipe", "pipe", "inherit"] });
    try {
      const replies = new Map<number, any>();
      let buf = "";
      child.stdout!.on("data", (chunk) => {
        buf += chunk;
        for (const line of buf.split("\n").slice(0, -1)) { try { const message = JSON.parse(line); replies.set(message.id, message); } catch { /* not a frame */ } }
        buf = buf.slice(buf.lastIndexOf("\n") + 1);
      });
      const ask = async (id: number, method: string, params: unknown) => {
        child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        for (const deadline = Date.now() + 20_000; !replies.has(id);) {
          if (Date.now() > deadline) throw new Error(`${method} timed out`);
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return replies.get(id);
      };
      const tools = (await ask(1, "tools/list", {})).result.tools as Array<{ name: string; _meta?: Record<string, unknown> }>;
      for (const name of ["session_read", "propose_page", "connectors"]) {
        expect(tools.find((tool) => tool.name === name)?._meta, name).toEqual({ "anthropic/alwaysLoad": false });
        // The call reaches the tool (here the harness is down), never "Unknown tool".
        const reply = await ask(2 + tools.findIndex((tool) => tool.name === name), "tools/call", { name, arguments: {} });
        expect(reply.error, name).toBeUndefined();
        expect(JSON.stringify(reply.result), name).not.toContain("Unknown tool");
      }
    } finally {
      child.stdin!.end();
      await waitForExit(child, { signal: "SIGTERM" });
    }
  }, 30_000);

  // #2037: when the bot's agents use is known, native tool search defers
  // every tool outside the chat-turn core and the bot's own pins. Every
  // name stays listed; a bot with little use keeps DEFERRED_AGENT_TOOL_NAMES.
  describe("known-use deferral (#2037)", () => {
    it("reads only core used from SAGAX_DEFER_KNOWN_USE", () => {
      expect(knownUseFromEnv({})).toBeUndefined();
      expect(knownUseFromEnv({ SAGAX_DEFER_KNOWN_USE: JSON.stringify({ core: "default", pinned: ["ask_bot"] }) })).toBeUndefined();
      expect(knownUseFromEnv({ SAGAX_DEFER_KNOWN_USE: "{bad" })).toBeUndefined();
      const used = knownUseFromEnv({ SAGAX_DEFER_KNOWN_USE: JSON.stringify({ core: "used", pinned: ["ask_bot", ""] }) });
      expect(used?.core).toBe("used");
      expect([...used!.pinned]).toEqual(["ask_bot"]);
    });

    it("defers everything outside the core and pins, and keeps every name", () => {
      const tools = availableTools(catalogProfileFromEnv(EVERYTHING));
      const pinned = new Set(["api_list", "claim"]);
      const marked = withDeferredRareTools(tools, { coordinating: false, knownUse: { core: "used", pinned } });
      expect(marked.map(({ _meta, ...tool }) => tool)).toEqual(tools);
      for (const tool of marked) {
        const keep = COMPACT_CORE_AGENT_TOOL_NAMES.has(tool.name) || tool.name === "shared_computer" || pinned.has(tool.name);
        expect(tool._meta?.["anthropic/alwaysLoad"], tool.name).toBe(keep ? undefined : false);
      }
      // Pins stay loaded even when they are in the rare set.
      expect(marked.find((tool) => tool.name === "api_list")?._meta?.["anthropic/alwaysLoad"]).toBeUndefined();
      expect(DEFERRED_AGENT_TOOL_NAMES.has("propose_routine")).toBe(true);
      expect(marked.find((tool) => tool.name === "propose_routine")?._meta).toEqual({ "anthropic/alwaysLoad": false });
    });

    it("keeps the current rare list when known use is absent or default", () => {
      const tools = availableTools(catalogProfileFromEnv(EVERYTHING));
      const plain = withDeferredRareTools(tools, { coordinating: false });
      expect(withDeferredRareTools(tools, { coordinating: false, knownUse: { core: "default", pinned: new Set(["api_list"]) } })).toEqual(plain);
    });

    it("serves the known-use marker from the proxy and leaves every name listed", async () => {
      const pins = JSON.stringify({ core: "used", pinned: ["api_list"] });
      const before = await listTools({ ...EVERYTHING, SAGAX_DEFER_RARE_TOOLS: "1", SAGAX_MERGED_TOOLS: "1" });
      const after = await listTools({ ...EVERYTHING, SAGAX_DEFER_RARE_TOOLS: "1", SAGAX_MERGED_TOOLS: "1", SAGAX_DEFER_KNOWN_USE: pins });
      // D-20261210-015: a family splits where known use defers its members
      // unlike each other, so the names compare as the tools they run.
      expect(offeredNames(after).sort()).toEqual(offeredNames(before).sort());
      const beforeLoaded = before.filter((tool) => tool._meta?.["anthropic/alwaysLoad"] !== false);
      const afterLoaded = after.filter((tool) => tool._meta?.["anthropic/alwaysLoad"] !== false);
      expect(afterLoaded.length).toBeLessThan(beforeLoaded.length);
      expect(after.find((tool) => tool.name === "api_list")?._meta?.["anthropic/alwaysLoad"]).toBeUndefined();
      expect(after.find((tool) => tool.name === "memory_search")?._meta).toEqual({ "anthropic/alwaysLoad": false });
      expect(after.find((tool) => tool.name === "ask_bot")?._meta?.["anthropic/alwaysLoad"]).toBeUndefined();
    }, 30_000);

    it("shrinks the loaded catalog bytes once use is known", () => {
      const tools = availableTools(catalogProfileFromEnv(EVERYTHING));
      const size = (list: Array<{ name: string; description?: string; inputSchema?: unknown; _meta?: Record<string, unknown> }>) =>
        JSON.stringify(list.filter((tool) => tool._meta?.["anthropic/alwaysLoad"] !== false).map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))).length;
      const before = mergeByAction(withDeferredRareTools(tools, { coordinating: false }));
      const after = mergeByAction(withDeferredRareTools(tools, { coordinating: false, knownUse: { core: "used", pinned: new Set() } }));
      expect(size(after)).toBeLessThan(size(before));
      // D-20261210-015: compared as the tools they run (a family splits by deferral).
      expect(offeredNames(after).sort()).toEqual(offeredNames(before).sort());
    });
  });

  // #2037: a compact Claude turn used to list the core and the pins whole and
  // hide every other tool behind search_tools / call_tool (two round trips a
  // call, names invisible). With ToolSearch the rest is listed by name and
  // deferred to it: a bot with no recorded use dropped from 34k to 18k
  // tokens of context floor (haiku, agents server alone), and every tool is
  // called by its own name.
  it("#2037: a compact Claude turn lists every tool by name and loads only the core and the pins up front", async () => {
    const plain = await listTools(EVERYTHING);
    const compact = await listTools({ ...EVERYTHING, SAGAX_COMPACT_TOOLS: JSON.stringify({ core: "default", pinned: ["propose_routine"] }), SAGAX_DEFER_RARE_TOOLS: "1" });
    const names = compact.map((tool) => tool.name);
    expect([...names].sort()).toEqual(plain.map((tool) => tool.name).sort());
    expect(names).not.toContain("search_tools");
    expect(names).not.toContain("call_tool");
    const loaded = compact.filter((tool) => tool._meta?.["anthropic/alwaysLoad"] !== false).map((tool) => tool.name);
    for (const name of ALWAYS_LOADED) if (names.includes(name)) expect(loaded).toContain(name);
    expect(loaded).toContain("propose_routine");
    expect(loaded).toContain("shared_computer");
    expect(loaded).not.toContain("update_agent_settings");
    expect(loaded).not.toContain("propose_team_setup");
    expect(loaded).not.toContain("start_thread");
    expect(loaded.every((name) => COMPACT_CORE_AGENT_TOOL_NAMES.has(name) || name === "propose_routine" || name === "shared_computer")).toBe(true);
    expect(compact.find((tool) => tool.name === "update_agent_settings")?._meta).toEqual({ "anthropic/alwaysLoad": false });
    // the bot's recorded use does not narrow the names: core "used" lists the same set
    const used = await listTools({ ...EVERYTHING, SAGAX_COMPACT_TOOLS: JSON.stringify({ core: "used", pinned: [] }), SAGAX_DEFER_RARE_TOOLS: "1" });
    expect(used.map((tool) => tool.name).sort()).toEqual([...names].sort());
    // an engine without ToolSearch keeps the directory pair and no marker
    const other = await listTools({ ...EVERYTHING, SAGAX_COMPACT_TOOLS: JSON.stringify({ core: "used", pinned: [] }) });
    expect(other.map((tool) => tool.name)).toContain("search_tools");
    expect(other.some((tool) => tool._meta !== undefined)).toBe(false);
  }, 60_000);

  it("withCompactNativeDeferral keeps a tool's own fields and marks all but the core, the pins and shared_computer", () => {
    const tools = [{ name: "ask_bot", description: "a" }, { name: "shared_computer", description: "s" }, { name: "update_agent_settings", description: "u", _meta: { kept: true } }, { name: "propose_routine", description: "p" }];
    const out = withCompactNativeDeferral(tools, { pinned: new Set(["propose_routine"]), coordinating: true });
    expect(out.map((tool) => tool._meta)).toEqual([undefined, undefined, { kept: true, "anthropic/alwaysLoad": false }, undefined]);
    expect(out.map((tool) => tool.description)).toEqual(["a", "s", "u", "p"]);
  });
});
