// #1703: catalog budget strategy. Groups keep every tool reachable; the
// margin rows document headroom to the measured provider limits.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  AGENT_TOOL_GROUPS,
  AGENTS_CATALOG_BYTES_SOFT_CEILING,
  AGENTS_CATALOG_TOOL_COUNT_LIMIT,
  applyCatalogGroups,
  catalogGroupListed,
  catalogGroupsOn,
  catalogMargin,
  formatCatalogMargin,
  listOfferedToolGroups,
  loadOfferedToolGroup,
  routeGroupCall,
  ungroupedOfferedTools,
  LIST_TOOL_GROUPS,
  LOAD_TOOL_GROUP,
} from "./agents-catalog-budget.ts";
import { availableTools, catalogProfileFromEnv, COMPACT_CORE_AGENT_TOOL_NAMES, DEFERRED_AGENT_TOOL_NAMES } from "./agents-catalog.ts";
import { resolveCatalogUse } from "./catalog-bridge.ts";
import { BRIDGE_USE_TOOL } from "../../shared/searched-tool-call.ts";
import { DEFAULT_TOOL_LIMIT } from "./chat-mcp-tools.ts";
import { childEnv } from "../testing/omb-env.ts";
import { waitForExit } from "../testing/cleanup.ts";

const PROXY = join(dirname(fileURLToPath(import.meta.url)), "agents-proxy.ts");

const wireBytes = (tools: readonly unknown[]) => Buffer.byteLength(JSON.stringify({ tools }), "utf8");

const EVERYTHING = {
  SAGAX_BOT_ID: "bot-a",
  SAGAX_CHIEF_OF_STAFF: "1",
  SAGAX_AGENT_API: "1",
  SAGAX_CLAIMS: "1",
  SAGAX_PERSPICAX_TOOLS: "1",
  SAGAX_SKILL_AUTHORING_ENABLED: "1",
  SAGAX_SHARED_COMPUTERS_ENABLED: "1",
  SAGAX_VOICE_NOTES: "1",
  SAGAX_MEETINGS: "1",
  SAGAX_ROUTE_MESSAGES: "1",
  SAGAX_SINGLE_STREAM: "1",
  SAGAX_GROUP_MEMORY: "1",
  SAGAX_MEMORY_ENABLED: "1",
  SAGAX_PHONE_TOOLS: "location,status",
  SAGAX_WEB_SEARCH: "1",
  SAGAX_VAULT_HTTP: "1",
  SAGAX_GITHUB_CONNECT: "1",
};

const GROUPS_ON = { SAGAX_CATALOG_GROUPS: "1" };

describe("instructions in the direct catalog (#11031)", () => {
  const tools = availableTools(catalogProfileFromEnv({ SAGAX_BOT_ID: "bot-a", SAGAX_CHIEF_OF_STAFF: "1" }));
  const description = (name: string) => tools.find((tool) => tool.name === name)?.description;

  it("teaches private HTML refresh and source readback", () => {
    expect(description("propose_page")).toContain("To refresh it from a source while private (html): source, interval_seconds.");
    expect(description("propose_page")).toContain("Read back with page_comments action source.");
  });

  it("tracks each skill step and waits for the person's restart point", () => {
    expect(description("task_list")).toContain("Multi-step skills: call step after each step with skill name, same title, step number from 1, label, status, optional note. On failure or pause, wait for the person, then resume at the requested step.");
  });

  it("describes a pinnable comparison and its empty state", () => {
    expect(description("show_widget")).toContain("For comparisons to pin on the home screen, propose a ListView with up to two ListViewItem rows of two Text children each (label then value). If empty, use Caption.");
  });
});

describe("agents catalog budget strategy (#1703)", () => {
  it("matches the measured chat-completions tool count limit", () => {
    expect(AGENTS_CATALOG_TOOL_COUNT_LIMIT).toBe(DEFAULT_TOOL_LIMIT);
    expect(AGENTS_CATALOG_TOOL_COUNT_LIMIT).toBe(128);
    expect(AGENTS_CATALOG_BYTES_SOFT_CEILING).toBe(165_000);
  });

  it("puts every non-core offered tool in exactly one group", () => {
    const profiles = [
      catalogProfileFromEnv(EVERYTHING),
      catalogProfileFromEnv({ ...EVERYTHING, SAGAX_ROOM_TURN: "1", SAGAX_GROUP_TURN: "1", SAGAX_OWN_THREAD_CREATION: "1" }),
      catalogProfileFromEnv({ ...EVERYTHING, SAGAX_CHIEF_OF_STAFF: "0", SAGAX_CREATE_BOTS: "1" }),
      catalogProfileFromEnv({ SAGAX_BOT_ID: "bot-a", SAGAX_EXTERNAL_RUNTIME: "1" }),
    ];
    for (const profile of profiles) {
      const tools = availableTools(profile);
      expect(ungroupedOfferedTools(tools), JSON.stringify(ungroupedOfferedTools(tools))).toEqual([]);
    }
    const seen = new Set<string>();
    for (const group of AGENT_TOOL_GROUPS) {
      for (const name of group.tools) {
        expect(seen.has(name), name).toBe(false);
        seen.add(name);
        expect(COMPACT_CORE_AGENT_TOOL_NAMES.has(name), `${name} is core and must not be grouped`).toBe(false);
      }
    }
    for (const name of DEFERRED_AGENT_TOOL_NAMES) {
      expect(seen.has(name) || COMPACT_CORE_AGENT_TOOL_NAMES.has(name), `deferred ${name} has no group`).toBe(true);
    }
  });

  it("lists only the core and discovery tools when groups mode is on", () => {
    expect(catalogGroupsOn({})).toBe(false);
    expect(catalogGroupsOn(GROUPS_ON)).toBe(true);
    const full = availableTools(catalogProfileFromEnv(EVERYTHING));
    expect(applyCatalogGroups(full, {})).toBe(full);
    const listed = applyCatalogGroups(full, GROUPS_ON);
    const names = listed.map((tool) => tool.name);
    expect(names.slice(-3)).toEqual([LIST_TOOL_GROUPS, LOAD_TOOL_GROUP, BRIDGE_USE_TOOL]);
    for (const name of names.slice(0, -3)) {
      expect(catalogGroupListed(name), name).toBe(true);
    }
    expect(wireBytes(listed), `full=${wireBytes(full)} groups=${wireBytes(listed)}`).toBeLessThan(wireBytes(full) / 2);
    expect(listed.length).toBeLessThan(full.length);
  });

  it("loads every offered tool through a group and use_tool", () => {
    const full = availableTools(catalogProfileFromEnv(EVERYTHING));
    const { groups } = listOfferedToolGroups(full);
    expect(groups.length).toBeGreaterThan(5);
    const reachable = new Set<string>();
    for (const group of groups) {
      const loaded = loadOfferedToolGroup(full, group.id);
      expect("error" in loaded, group.id).toBe(false);
      if ("error" in loaded) continue;
      expect(loaded.tools.map((tool) => tool.name).sort()).toEqual([...group.tools].sort());
      for (const tool of loaded.tools) {
        reachable.add(tool.name);
        const original = full.find((entry) => entry.name === tool.name)!;
        expect(tool.inputSchema).toEqual(original.inputSchema);
        expect(resolveCatalogUse(full, { name: tool.name, arguments: {} })).toEqual({
          name: tool.name,
          arguments: {},
        });
      }
    }
    for (const tool of full) {
      if (COMPACT_CORE_AGENT_TOOL_NAMES.has(tool.name)) continue;
      expect(reachable.has(tool.name), tool.name).toBe(true);
    }
    expect(loadOfferedToolGroup(full, "no_such_group")).toMatchObject({ error: expect.stringContaining("Unknown tool group") });
    expect(routeGroupCall(full, LIST_TOOL_GROUPS, {}).kind).toBe("answer");
    expect(routeGroupCall(full, LOAD_TOOL_GROUP, { id: "routines" }).kind).toBe("answer");
    expect(routeGroupCall(full, "list_bots", {}).kind).toBe("pass");
  });

  it("documents remaining margin per profile against the soft ceiling and tool limit", () => {
    const profiles: Record<string, Record<string, string>> = {
      "direct+skills+shared+voice": {
        SAGAX_BOT_ID: "bot-golden",
        SAGAX_CHIEF_OF_STAFF: "1",
        SAGAX_SKILL_AUTHORING_ENABLED: "1",
        SAGAX_SHARED_COMPUTERS_ENABLED: "1",
        SAGAX_VOICE_NOTES: "1",
      },
      "direct": { SAGAX_BOT_ID: "bot-golden", SAGAX_CHIEF_OF_STAFF: "1" },
      "direct+non-chief": { SAGAX_BOT_ID: "bot-golden", SAGAX_CHIEF_OF_STAFF: "0" },
      "room+own-thread+skills+shared+voice": {
        SAGAX_BOT_ID: "bot-golden",
        SAGAX_CHIEF_OF_STAFF: "1",
        SAGAX_ROOM_TURN: "1",
        SAGAX_GROUP_TURN: "1",
        SAGAX_OWN_THREAD_CREATION: "1",
        SAGAX_SKILL_AUTHORING_ENABLED: "1",
        SAGAX_SHARED_COMPUTERS_ENABLED: "1",
        SAGAX_VOICE_NOTES: "1",
      },
      "room+non-chief": {
        SAGAX_BOT_ID: "bot-golden",
        SAGAX_CHIEF_OF_STAFF: "0",
        SAGAX_ROOM_TURN: "1",
        SAGAX_GROUP_TURN: "1",
      },
      "external": { SAGAX_BOT_ID: "bot-golden", SAGAX_EXTERNAL_RUNTIME: "1" },
      "widest+perspicax": EVERYTHING,
    };

    const lines: string[] = [
      "agents catalog budget margins (#1703)",
      `soft_ceiling_bytes=${AGENTS_CATALOG_BYTES_SOFT_CEILING}`,
      `tool_count_limit=${AGENTS_CATALOG_TOOL_COUNT_LIMIT}`,
      "",
    ];

    for (const [name, env] of Object.entries(profiles)) {
      const full = availableTools(catalogProfileFromEnv(env));
      const fullWire = wireBytes(full);
      const grouped = applyCatalogGroups(full, GROUPS_ON);
      const groupWire = wireBytes(grouped);
      const margin = catalogMargin({
        profile: name,
        bytes: fullWire,
        tools: full.length,
        baseline: fullWire,
      });
      expect(margin.headroomToSoftCeiling, name).toBeGreaterThan(0);
      // Goldens profiles stay under 128 tools. The widest Perspicax turn can
      // pass 128; chat-mcp already defers the overflow (tool_search/tool_call),
      // and groups mode keeps the listed count small.
      if (name !== "widest+perspicax") {
        expect(margin.headroomToToolLimit, `${name} tools=${full.length}`).toBeGreaterThan(0);
      } else {
        expect(grouped.length, "groups mode listed count").toBeLessThanOrEqual(AGENTS_CATALOG_TOOL_COUNT_LIMIT);
      }
      lines.push(formatCatalogMargin(margin));
      lines.push(`  groups_mode_bytes=${groupWire} saved=${fullWire - groupWire}`);
      expect(groupWire).toBeLessThan(AGENTS_CATALOG_BYTES_SOFT_CEILING);
      expect(groupWire).toBeLessThan(fullWire);
    }

    console.log(lines.join("\n"));
    expect(lines.length).toBeGreaterThan(5);
  });

  // #4518: what left a description to bring the widest list back under its
  // ceiling still reaches the bot, from the tool beside it or the refusal.
  describe("trimmed text still reaches the bot (#4518)", () => {
    type Schema = { description?: string; properties?: Record<string, Schema>; items?: Schema; type?: unknown; enum?: unknown };
    const tool = (tools: ReturnType<typeof availableTools>, name: string) => {
      const found = tools.find((entry) => entry.name === name);
      expect(found, name).toBeDefined();
      return found as unknown as { description: string; inputSchema: Schema };
    };
    const widest = () => availableTools(catalogProfileFromEnv(EVERYTHING));

    // A Claude turn loads a deferred tool's schema alone (ToolSearch, or a
    // pinned tool in compact mode): each of these must teach its own rules.
    const ROUTINE_RULES: Array<[string, RegExp]> = [
      ["cron: five fields", /5 fields \(min hour dom month dow\)/],
      ["cron: an IANA time zone", /IANA/],
      ["once: RFC3339 with an offset", /once: future RFC3339 with offset/],
      ["weekly and daily: local HH:MM", /weekly\/daily: local HH:MM/],
      ["every_day clears weekdays", /"every_day":\{"type":"boolean","description":"update: true clears/],
      ["all_day clears the window", /"all_day":\{"type":"boolean","description":"update: true clears/],
      ["never_ends clears ends_at", /"never_ends":\{"type":"boolean","description":"update: true clears ends_at/],
      ["clear_timeout clears timeout_minutes", /"clear_timeout":\{"type":"boolean","description":"update: true clears timeout_minutes/],
      ["folder null removes", /"folder":\{[^}]*"description":"(?:[^"\\]|\\.)*null removes/],
      ["model null resets", /"model":\{[^}]*"description":"(?:[^"\\]|\\.)*null resets/],
      ["goal null removes", /"goal":\{[^}]*"description":"(?:[^"\\]|\\.)*null removes/],
      ["watch null clears", /"watch":\{"type":\["object","null"\],"description":"(?:[^"\\]|\\.)*null clears/],
      ["watch shape", /kind:\\"watch\\", source:\{type: files\|command\|tool/],
      ["act_as empty string is own access", /\\"\\" = own access/],
    ];
    // M-20261210-003: save_artifact and update_artifact left the list; a page
    // that refreshes itself is propose_page with a source, which teaches the
    // same rules (its sandbox line says "Sandboxed, no network").
    const ARTIFACT_RULES: Array<[string, RegExp]> = [
      ["no network", /Sandboxed, no network/],
      ["window.sagax.data", /window\.sagax\.data/],
      ["window.sagax.onData", /window\.sagax\.onData/],
      ["tool source shape", /\{kind:\\"tool\\",tool,args\}/],
      ["command source shape", /\{kind:\\"command\\",command\}/],
      ["null removes the source", /null removes it/],
    ];

    it("teaches every routine and artifact rule in each tool loaded alone", () => {
      const tools = widest();
      for (const [name, rules] of [
        ["propose_routine", ROUTINE_RULES], ["propose_routine_action", ROUTINE_RULES],
        ["propose_page", ARTIFACT_RULES],
      ] as const) {
        const alone = JSON.stringify(tool(tools, name));
        for (const [rule, pattern] of rules) expect(alone, `${name}: ${rule}`).toMatch(pattern);
      }
    });

    it("lists in phone_tool only the fields of the offered phone tools", () => {
      const props = (tools: string) => Object.keys(tool(availableTools(catalogProfileFromEnv({ ...EVERYTHING, SAGAX_PHONE_TOOLS: tools })), "phone_tool").inputSchema.properties!).sort();
      expect(props("location,status")).toEqual(["precise", "reason", "request_id", "tool"]);
      expect(props("contacts")).toEqual(["fields", "limit", "query", "reason", "request_id", "tool"]);
      // Alarms also carry the duration to start a timer and the ID to cancel it.
      expect(props("alarms")).toEqual(["action", "durationSeconds", "hour", "label", "limit", "minute", "reason", "request_id", "timerId", "tool"]);
      expect(props("location,contacts,reminders,calendar,home,alarms,photos,shortcut,clipboard,status")).toEqual([
        "action", "due", "durationSeconds", "end", "fields", "from", "home", "hour", "input", "label", "limit", "list", "location", "max", "minute", "name", "notes",
        "precise", "query", "reason", "request_id", "scene", "start", "timerId", "title", "to", "tool",
      ]);
    });

    it("gives the form and checklist examples that left ask_choice's description in its refusal", async () => {
      const { cardRefusalText } = await import("../../shared/card-rules.ts");
      const description = tool(widest(), "ask_choice").description;
      expect(description).toContain("ONE form (questions)");
      expect(description).toContain("a checklist (items, actions)");
      expect(description).toContain("refused with an example");
      const form = cardRefusalText({ rule: "several-questions", reason: "two questions" }, "ask_choice");
      expect(form).toMatch(/Example: ask_choice \{.*"questions":\[\{"question":"Standup, 9:00 to 9:15","kind":"choice","options":\[/);
      const checklist = cardRefusalText({ rule: "list-in-prose", reason: "a list" }, "ask_choice");
      expect(checklist).toMatch(/Example: ask_choice \{.*"items":\[.*"actions":\["Post selected","Skip tonight"\]/);
    });

    it("keeps each moved rule in the tool's own schema", () => {
      const tools = widest();
      const routine = tool(tools, "propose_routine").inputSchema.properties!;
      expect(routine.for_bot_id!.description).toMatch(/ANOTHER bot.*list_bots.*permissions/);
      expect(routine.enabled!.description).toMatch(/false creates it paused/);
      expect(tool(tools, "propose_routine_action").inputSchema.properties!.for_bot_id!.description).toMatch(/ANOTHER bot.*keeps its owner/);
      const send = tool(tools, "send_prompt").inputSchema.properties!;
      expect(send.on_busy!.description).toMatch(/supersede stops a running turn you started.*never someone else's/);
      expect(send.priority!.description).toMatch(/never interrupting a running turn/);
      expect(send.idempotency_key!.description).toContain("409 idempotency_key_reused");
      const mcp = tool(tools, "add_mcp_server");
      expect(mcp.description).toMatch(/Omit any secret not given and name the missing key/);
      expect(mcp.description).toMatch(/never both/);
      const line = tool(tools, "phone_line_contact").inputSchema.properties!;
      expect(line.hide_owner_name!.description).toMatch(/Never reveal/);
      expect(line.summarize_to_owner!.description).toMatch(/Default true/);
      expect(tool(tools, "remote_support_open").description).toMatch(/technician is their name and organization, 2 hours \(24 at most\)/);
    });
  });

  it("serves groups mode from the agents proxy", async () => {
    const env = { ...EVERYTHING, ...GROUPS_ON, SAGAX_CATALOG_BRIDGE: "0" };
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("SAGAX_")));
    const child = spawn(process.execPath, [PROXY], {
      env: { ...inherited, ...childEnv(), SAGAX_HARNESS_URL: "http://127.0.0.1:9", SAGAX_COMMS_TOKEN: "t", ...env },
      stdio: ["pipe", "pipe", "inherit"],
    });
    try {
      const reply = await new Promise<{ result: { tools: Array<{ name: string }> } }>((resolve, reject) => {
        let buf = "";
        child.stdout!.on("data", (chunk) => {
          buf += chunk;
          const line = buf.split("\n").slice(0, -1).find((entry) => entry.includes('"id":7'));
          if (line) resolve(JSON.parse(line));
        });
        child.on("error", reject);
        child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }) + "\n");
      });
      const names = reply.result.tools.map((tool) => tool.name);
      expect(names.slice(-3)).toEqual([LIST_TOOL_GROUPS, LOAD_TOOL_GROUP, BRIDGE_USE_TOOL]);
      expect(names).toContain("list_bots");
      expect(names).not.toContain("propose_routine");
    } finally {
      child.stdin!.end();
      await waitForExit(child, { signal: "SIGTERM" });
    }
  }, 30_000);
});
