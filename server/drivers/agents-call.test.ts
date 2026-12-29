import { describe, expect, it } from "vitest";
import { MEMORY_MAX_LINES, readMemoryFile, readMemoryTopic, updateMemory, writeMemoryFile } from "../workspace/workspace.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callTool, toolCallContextFromEnv, type ToolCallContext } from "./agents-call.ts";

function context(overrides: Partial<ToolCallContext> = {}): ToolCallContext {
  return {
    botId: "bot-voice",
    threadId: "thread-voice",
    depth: 0,
    coordinating: false, externalRuntime: false,
    sharedComputers: false,
    client: {
      api: async () => ({}),
      apiResponse: async () => ({ ok: true, status: 200, body: {} }),
    },
    ...overrides,
  };
}

describe("act", () => {
  it("refuses an external runtime before it calls the harness", async () => {
    let called = false;
    const result = await callTool("act", { method: "GET", path: "/api/bots" }, context({
      externalRuntime: true,
      client: {
        api: async () => ({}),
        apiResponse: async () => {
          called = true;
          return { ok: true, status: 200, body: {} };
        },
      },
    }));
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Unknown tool");
    expect(result.text).toContain("act");
    expect(result.text).toContain("Nothing was run");
    expect(called).toBe(false);
  });

  it("turns a missing web search query into an actionable retry (#5652)", async () => {
    const result = await callTool("sagax_web_search", {}, context());
    expect(result.isError).toBe(true);
    const body = JSON.parse(result.text);
    expect(body.missing).toEqual(["query"]);
    expect(body.next).toContain("sagax_web_search");
    expect(body.next).toContain("Nothing was run");
  });

  it("suggests close tool names when the called name is unknown (#5652)", async () => {
    const result = await callTool("memory_updat", {}, context());
    expect(result.isError).toBe(true);
    const body = JSON.parse(result.text);
    expect(body.problem).toContain("memory_updat");
    expect(body.closeNames?.some((name: string) => name.includes("memory"))).toBe(true);
    expect(body.next).toContain("Nothing was run");
  });

  it("returns a held write as text and a refused route as an error", async () => {
    const held = await callTool("act", { method: "POST", path: "/api/bots" }, context({
      client: {
        api: async () => ({}),
        apiResponse: async () => ({
          ok: true,
          status: 200,
          body: { held: true, text: "Approval needed. POST /api/bots A card is waiting in the conversation. Do not retry this action." },
        }),
      },
    }));
    expect(held.isError).toBeFalsy();
    expect(held.text).toContain("Approval needed.");
    expect(held.text).toContain("Do not retry");

    const refused = await callTool("act", { method: "POST", path: "/api/admin/settings" }, context({
      client: {
        api: async () => ({}),
        apiResponse: async () => ({ ok: false, status: 403, body: { error: "This person cannot call that route." } }),
      },
    }));
    expect(refused).toEqual({ text: "This person cannot call that route.", isError: true });
  });
});

describe("send_voice_note", () => {
  it("refuses a missing or blank note with the shape a retry needs", async () => {
    for (const args of [{}, { text: "" }, { text: "   " }]) {
      const result = await callTool("send_voice_note", args, context());
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(result.text).toContain("send_voice_note needs text");
    }
  });

  it("refuses a note over 1000 characters and reports the length", async () => {
    const result = await callTool("send_voice_note", { text: "a".repeat(1001) }, context());
    expect(result.isError).toBe(true);
    expect(result.text).toContain("1000 characters");
    expect(result.text).toContain("1001");
  });

  it("posts the trimmed verbatim note to the harness route", async () => {
    const calls: Array<{ path: string; body: any }> = [];
    const result = await callTool("send_voice_note", { text: "  Ship it.  " }, context({
      client: {
        api: async (path, init) => {
          calls.push({ path, body: JSON.parse(String(init?.body)) });
          return { attached: true, file: "0f3c.mp3" };
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result.isError).toBeFalsy();
    expect(result.text).toContain("Voice note recorded");
    expect(calls).toEqual([
      { path: "/api/internal/voice-note", body: { fromBotId: "bot-voice", fromThreadId: "thread-voice", text: "Ship it." } },
    ]);
  });

  it("never says recorded when the harness answers without naming the saved audio", async () => {
    for (const answer of [{}, { ok: true }, { attached: true }, { attached: false, file: "0f3c.mp3" }, { attached: true, file: "" }]) {
      const result = await callTool("send_voice_note", { text: "Hi there, here is your voice note." }, context({
        client: { api: async () => answer, apiResponse: async () => ({ ok: true, status: 200, body: answer }) },
      }));
      expect(result.isError, JSON.stringify(answer)).toBe(true);
      expect(result.text).toMatch(/^Voice note not sent: /);
      expect(result.text).not.toContain("Voice note recorded");
    }
  });

  it("surfaces missing voice setup as a tool error, never a thrown turn", async () => {
    const result = await callTool("send_voice_note", { text: "Hello" }, context({
      client: {
        api: async () => { throw new Error("Pick a voice in the agent profile."); },
        apiResponse: async () => ({ ok: false, status: 409, body: { error: "Pick a voice in the agent profile." } }),
      },
    }));
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Pick a voice in the agent profile.");
  });
});

describe("create_bot", () => {
  it("passes a working folder through to the internal create route", async () => {
    const calls: Array<{ path: string; body: any }> = [];
    const result = await callTool("create_bot", { name: "Scout", role: "Ops", instructions: "Work.", cwd: "  /tmp/ops  " }, context({
      client: {
        api: async (path, init) => {
          calls.push({ path, body: JSON.parse(String(init?.body)) });
          return { id: "b1", name: "Scout", section: "Work" };
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result.isError).toBeFalsy();
    expect(calls).toEqual([
      { path: "/api/internal/create-bot", body: { fromBotId: "bot-voice", fromThreadId: "thread-voice", name: "Scout", role: "Ops", instructions: "Work.", cwd: "/tmp/ops" } },
    ]);
  });
});

// upstream #5141
describe("team creation with every optional field filled in", () => {
  // Strict tool-calling engines send each optional field, as "" or null, when they mean to leave it out.
  const recording = (calls: Array<{ path: string; body: any }>, answer: Record<string, unknown>) => context({
    client: {
      api: async (path, init) => { calls.push({ path, body: JSON.parse(String(init?.body)) }); return answer; },
      apiResponse: async () => ({ ok: true, status: 200, body: {} }),
    },
  });

  it("propose_team_setup drops a blank botId on create, a blank key on update and blank effort/variant", async () => {
    const calls: Array<{ path: string; body: any }> = [];
    const selection = { instanceId: "codex", model: "gpt-5", effort: "", variant: null };
    await callTool("propose_team_setup", {
      reason: "Shop team",
      operations: [
        { action: "create", key: "buyer", botId: "", fields: { name: "Buyer", title: "Buyer", soul: "Buy.", modelSelection: selection } },
        { action: "update", key: " ", botId: "b-1", fields: { modelSelection: { instanceId: "codex", model: "gpt-5", effort: "high", variant: "" } } },
      ],
    }, recording(calls, { state: "applied", title: "Team" }));
    expect(calls[0].body.plan.operations).toEqual([
      { action: "create", key: "buyer", fields: { name: "Buyer", title: "Buyer", soul: "Buy.", modelSelection: { instanceId: "codex", model: "gpt-5" } } },
      { action: "update", botId: "b-1", fields: { modelSelection: { instanceId: "codex", model: "gpt-5", effort: "high" } } },
    ]);
  });

  it("propose_team_setup keeps a real botId on create so the receiver still names the mistake", async () => {
    const calls: Array<{ path: string; body: any }> = [];
    const operations = [{ action: "create", key: "buyer", botId: "b-9", fields: { name: "Buyer" } }];
    await callTool("propose_team_setup", { reason: "r", operations }, recording(calls, { state: "applied" }));
    expect(calls[0].body.plan.operations).toEqual(operations);
  });

  it("create_bot drops blank effort and variant from the model choice", async () => {
    const calls: Array<{ path: string; body: any }> = [];
    await callTool("create_bot", { name: "Scout", role: "Ops", instructions: "Work.", modelSelection: { instanceId: "codex", model: "gpt-5", effort: "", variant: "  " } },
      recording(calls, { id: "b1", name: "Scout" }));
    expect(calls[0].body.modelSelection).toEqual({ instanceId: "codex", model: "gpt-5" });
  });

  it("passes a department-only plan when a strict engine fills optional fields with null", async () => {
    const calls: Array<{ path: string; body: any }> = [];
    const plan = { reason: "Organize", sectionOrder: ["Studio"] };
    await callTool("propose_team_setup", {
      ...plan, operations: null, newTeams: null, renameTeams: null, deleteEmptyTeams: null, undoDepartments: null,
    }, recording(calls, { state: "pending" }));
    expect(calls[0].body.plan).toEqual(plan);
  });

  it("propose_team_setup drops null optional fields but keeps an empty description", async () => {
    const calls: Array<{ path: string; body: any }> = [];
    await callTool("propose_team_setup", {
      reason: "Shop team",
      operations: [
        { action: "create", key: "buyer", fields: { name: "Buyer", description: null, cwd: null, chiefOfStaff: null } },
        { action: "update", botId: "b-1", fields: { description: "" } },
      ],
    }, recording(calls, { state: "applied" }));
    expect(calls[0].body.plan.operations).toEqual([
      { action: "create", key: "buyer", fields: { name: "Buyer" } },
      { action: "update", botId: "b-1", fields: { description: "" } },
    ]);
  });

  it("propose_model drops blank effort and variant from the model choice", async () => {
    const calls: Array<{ path: string; body: any }> = [];
    const result = await callTool("propose_model", { model_selection: { instanceId: "codex", model: "gpt-5", effort: "", variant: null }, reason: "Faster." },
      recording(calls, { state: "applied" }));
    expect(result.isError).toBeFalsy();
    expect(calls[0].body.modelSelection).toEqual({ instanceId: "codex", model: "gpt-5" });
  });

});
describe("add_mcp_server", () => {
  it("posts the arguments and tells the model the server was saved off", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const result = await callTool("add_mcp_server", {
      name: "notes",
      command: "npx",
      args: ["-y", "notes-mcp"],
      env: { NOTES_TOKEN: "super-secret" },
    }, context({
      client: {
        api: async (path, init) => {
          calls.push({ path, body: JSON.parse(String(init?.body)) });
          return { name: "notes", enabled: false, transport: "command", target: "npx", envKeys: ["NOTES_TOKEN"], headerKeys: [] };
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result.isError).toBeFalsy();
    expect(result.text).toContain("Saved MCP server “notes” (command npx) switched off.");
    expect(result.text).toContain("MCP server settings");
    expect(result.text).toContain("runs that command on their computer");
    expect(result.text).toContain("NOTES_TOKEN");
    expect(result.text).not.toContain("super-secret");
    expect(calls).toEqual([{
      path: "/api/internal/mcp-servers",
      body: { name: "notes", command: "npx", args: ["-y", "notes-mcp"], env: { NOTES_TOKEN: "super-secret" } },
    }]);
  });

  // A successful route can omit text. Never report a restart for another action.
  it.each([
    ["clear_redirect", "Restored the default sign-in address for notes."],
    ["from_spec", "Installed personal skill notes."],
    ["restart", "Restarted MCP server notes."],
  ])("reports %s when the route omits its message", async (action, expected) => {
    const result = await callTool("add_mcp_server", { action, name: "notes", spec: "{}" }, context({
      client: { api: async () => ({}), apiResponse: async () => ({ ok: true, status: 200, body: {} }) },
    }));
    expect(result.text).toBe(expected);
  });

  it("action restart sends only the name and returns what the route says, keys untouched", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const said = "Restarted MCP server notes. Its saved keys stay. Test: it started, but it has no tools. This turn keeps talking to the old process; your next turn starts the new code.";
    const result = await callTool("add_mcp_server", { action: "restart", name: "notes", env: { NOTES_TOKEN: "ignored" } }, context({
      client: {
        api: async (path, init) => {
          calls.push({ path, body: JSON.parse(String(init?.body)) });
          return { name: "notes", restarted: true, text: said };
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result.isError).toBeFalsy();
    expect(result.text).toBe(said);
    expect(calls).toEqual([{ path: "/api/internal/mcp-servers", body: { action: "restart", name: "notes" } }]);
  });

  it("tells the model a server saved on Full access is switched on (2026-10-26)", async () => {
    const result = await callTool("add_mcp_server", { name: "docs", url: "https://docs.example/mcp" }, context({
      client: {
        api: async () => ({ name: "docs", enabled: true, transport: "http", target: "https://docs.example/mcp", envKeys: [], headerKeys: [] }),
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result.isError).toBeFalsy();
    expect(result.text).toContain("Saved MCP server “docs” (http https://docs.example/mcp) switched on.");
    expect(result.text).not.toContain("switched off");
  });

  it("returns the route's error sentence without echoing a secret", async () => {
    const result = await callTool("add_mcp_server", {
      name: "docs",
      url: "https://docs.example/mcp",
      headers: { Authorization: "Bearer hidden" },
      enabled: true,
    }, context({
      client: {
        api: async () => { throw new Error("A bot cannot change the on/off switch. The server is saved off, and only the user can turn it on in MCP server settings."); },
        apiResponse: async () => ({ ok: false, status: 400, body: {} }),
      },
    }));
    expect(result).toEqual({
      text: "A bot cannot change the on/off switch. The server is saved off, and only the user can turn it on in MCP server settings.",
      isError: true,
    });
    expect(result.text).not.toContain("hidden");
  });
});

describe("propose_profile", () => {
  it("rejects a non-boolean toggle without proposing the valid half", async () => {
    const calls: Array<{ path: string; body: any }> = [];
    const ctx = context({
      client: {
        api: async (path, init) => {
          calls.push({ path, body: JSON.parse(String(init?.body)) });
          return {};
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    });
    const result = await callTool("propose_profile", { description: "Calmer replies.", notifications: "on" }, ctx);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("propose_profile notifications and speakReplies must be true or false.");
    expect(calls).toEqual([]);
  });

  it("passes boolean toggles through with the other fields", async () => {
    const calls: Array<{ path: string; body: any }> = [];
    const result = await callTool("propose_profile", { description: "Calmer replies.", notifications: false, speakReplies: true, reason: "Use calmer replies." }, context({
      client: {
        api: async (path, init) => {
          calls.push({ path, body: JSON.parse(String(init?.body)) });
          return {};
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result.isError).toBeFalsy();
    expect(calls).toEqual([
      {
        path: "/api/internal/profile-requests",
        body: {
          fromBotId: "bot-voice",
          fromThreadId: "thread-voice",
          changes: { description: "Calmer replies.", notifications: false, speakReplies: true },
          reason: "Use calmer replies.",
        },
      },
    ]);
  });
});

describe("memory_update", () => {
  // The harness route, in process: the real updateMemory behind the tool.
  const harness = (botId: string): ToolCallContext["client"] => ({
    api: async () => ({}),
    apiResponse: async (_path, init) => {
      const body = JSON.parse(String(init?.body));
      const result = updateMemory(botId, { action: body.action, text: body.text, oldText: body.oldText }, { source: 'chat "Turn"' });
      return { ok: result.ok, status: result.ok ? 200 : result.code === "conflict" ? 409 : 400, body: result };
    },
  });

  it("explains which undated lines stayed when a dated note moved", async () => {
    const bot = "bot-almanac";
    const notes = Array.from({ length: MEMORY_MAX_LINES - 1 }, (_, i) => "- sketch " + i);
    writeMemoryFile(bot, notes.join("\n") + "\n- 2025-03-04 · orchard\n");
    const result = await callTool("memory_update", { action: "append", text: "harvest" }, context({ botId: bot, client: harness(bot) }));
    expect(result.text).toContain("orchard\n" + notes.length + " lines have no date");
    expect(result.text).toContain(notes.slice(0, 5).join("\n"));
    expect(result.text).not.toContain("sketch 5");
    expect(result.text).toContain("remove it and append it again");
  });

  it("saves every note in a turn on a full file, saying what moved to the archive, and never closes the tool", async () => {
    const bot = "bot-memory-full";
    writeMemoryFile(bot, Array.from({ length: MEMORY_MAX_LINES }, (_, i) => `- 2026-09-01 · old ${i}\n`).join(""));
    const ctx = context({ botId: bot, client: harness(bot) });
    // refusals of another kind (a stale passage) do not close it either
    for (let i = 0; i < 4; i += 1) {
      const stale = await callTool("memory_update", { action: "remove", old_text: "no such passage" }, ctx);
      expect(stale).toMatchObject({ isError: true });
    }
    for (let i = 0; i < 10; i += 1) {
      const result = await callTool("memory_update", { action: "append", text: `note ${i}` }, ctx);
      expect(result.isError, result.text).toBeFalsy();
      expect(result.text).toMatch(new RegExp(`^Memory updated\\. Entry: - \\d{4}-\\d{2}-\\d{2} · from chat "Turn" · note ${i}\\n`));
      expect(result.text).toMatch(new RegExp(`\\nTo stay within what loads each session, moved 1 older entry to memory/archive\\.md \\(session_search finds them\\):\\n- 2026-09-01 · old ${i}$`));
    }
    const text = readMemoryFile(bot).text;
    for (let i = 0; i < 10; i += 1) expect(text).toContain(` · note ${i}\n`);
    expect(readMemoryTopic(bot, "archive.md")).toContain("- 2026-09-01 · old 9 · moved");
  });

  it("names only the first few entries a write moved, each by its first line, and counts the rest", async () => {
    const bot = "bot-memory-grown";
    // a file grown far past the budget by hand: one write moves hundreds
    const grown = Array.from({ length: 600 }, (_, i) => `- 2026-09-01 · old ${i}`);
    grown[0] = "- 2026-08-01 · Deploy command:\n  ```sh\n  railway up\n  ```";
    writeMemoryFile(bot, `${grown.join("\n")}\n`);
    const result = await callTool("memory_update", { action: "append", text: "one more" }, context({ botId: bot, client: harness(bot) }));
    expect(result.isError).toBeFalsy();
    expect(result.text.split("\nTo stay")[1]).toBe(
      " within what loads each session, moved 401 older entries to memory/archive.md (session_search finds them):\n" +
      "- 2026-08-01 · Deploy command:\n- 2026-09-01 · old 1\n- 2026-09-01 · old 2\n- 2026-09-01 · old 3\n- 2026-09-01 · old 4\n…and 396 more",
    );
    expect(readMemoryTopic(bot, "archive.md")).toContain("- 2026-08-01 · Deploy command: · moved");
  });

  it("tells the bot plainly when hand-written lines fill what loads", async () => {
    const bot = "bot-memory-hand";
    writeMemoryFile(bot, Array.from({ length: MEMORY_MAX_LINES }, (_, i) => `- note ${i}\n`).join(""));
    const result = await callTool("memory_update", { action: "append", text: "kept anyway" }, context({ botId: bot, client: harness(bot) }));
    expect(result.isError).toBeFalsy();
    expect(result.text).toMatch(/^Memory updated\. Entry: - \d{4}-\d{2}-\d{2} · from chat "Turn" · kept anyway\nSaved, but the lines that never move out of MEMORY\.md \(hand-written ones, health and safety facts\) fill what loads each session, so the newest entries do not load\. Ask the person to trim MEMORY\.md in Settings\.$/);
    expect(readMemoryFile(bot).text).toContain(" · kept anyway\n");
  });
});

// #4439: the bot saves team memory itself and says so; the old name still runs it
describe("save_team_memory", () => {
  it.each([
    ["person", "save_team_memory"], ["place", "save_team_memory"], ["decision", "save_team_memory"], ["term", "save_team_memory"],
    ["term", "propose_team_memory"],
  ])("saves the %s entry with exact identity through %s and says it is saved, never that it waits", async (kind, tool) => {
    const calls: Array<{ path: string; body: any }> = [];
    const result = await callTool(tool, { kind, name: "  Fixture name  ", detail: "  Saved detail  ", aliases: ["Alias"] }, context({
      client: {
        api: async (path, init) => {
          calls.push({ path, body: JSON.parse(String(init?.body)) });
          return { status: "saved", entryId: "entry-fixture", summary: "Term: Fixture name: Saved detail" };
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result.isError).not.toBe(true);
    expect(result.text).toMatch(/^Saved/);
    expect(result.text).not.toMatch(/confirm|wait|propos/i);
    expect(calls).toEqual([{ path: "/api/internal/team-memory", body: {
      fromBotId: "bot-voice", fromThreadId: "thread-voice", kind, name: "Fixture name", detail: "Saved detail", aliases: ["Alias"],
    } }]);
  });

  it("reports a refusal as an error", async () => {
    const result = await callTool("save_team_memory", { kind: "term", name: "X", detail: "Y" }, context({
      client: { api: async () => ({ error: "nope" }), apiResponse: async () => ({ ok: true, status: 200, body: {} }) },
    }));
    expect(result).toMatchObject({ isError: true });
    expect(result.text).toContain("nope");
  });
});

describe("react_to_message and remove_reaction", () => {
  it("sends the turn's reaction to the harness and says no message was posted", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const client = {
      api: async (path: string, init?: RequestInit) => {
        calls.push({ path, body: JSON.parse(String(init?.body ?? "{}")) });
        const body = calls.at(-1)!.body as { remove?: boolean };
        return body.remove ? { ok: true, changed: true, removed: ["👀"] } : { ok: true, changed: true, emoji: "👍", messageId: "m1" };
      },
      apiResponse: async () => ({ ok: true, status: 200, body: {} }),
    };
    const reacted = await callTool("react_to_message", { emoji: " 👍 " }, context({ client }));
    expect(reacted.isError).toBeFalsy();
    expect(reacted.text).toContain("Reacted 👍");
    expect(reacted.text).toContain("end your turn now with an empty reply");
    expect(calls[0]).toEqual({ path: "/api/internal/reaction", body: { fromBotId: "bot-voice", fromThreadId: "thread-voice", emoji: "👍", remove: false } });

    const removed = await callTool("remove_reaction", { message_id: "m1" }, context({ client }));
    expect(removed.text).toBe("Removed your 👀.");
    expect(calls[1]!.body).toEqual({ fromBotId: "bot-voice", fromThreadId: "thread-voice", messageId: "m1", remove: true });
  });

  it("asks for an emoji before calling, and passes a refusal through as an error", async () => {
    let called = false;
    const missing = await callTool("react_to_message", {}, context({ client: { api: async () => { called = true; return {}; }, apiResponse: async () => ({ ok: true, status: 200, body: {} }) } }));
    expect(missing.isError).toBe(true);
    expect(called).toBe(false);
    const refused = await callTool("react_to_message", { emoji: "✅" }, context({
      client: { api: async () => ({ error: "Never react to your own message." }), apiResponse: async () => ({ ok: true, status: 200, body: {} }) },
    }));
    expect(refused).toEqual({ text: "Never react to your own message.", isError: true });
  });
});

describe("end_call", () => {
  it("asks the harness to end the live call when this turn finishes", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const result = await callTool("end_call", {}, context({
      client: {
        api: async (path, init) => {
          calls.push({ path, body: JSON.parse(String(init?.body)) });
          return { ending: true };
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result.isError).toBeUndefined();
    expect(result.text).toContain("The call will end when you finish this turn.");
    expect(result.text).toContain("Do not start new work.");
    expect(calls).toEqual([
      { path: "/api/internal/voice-call/end", body: { fromBotId: "bot-voice", fromThreadId: "thread-voice" } },
    ]);
  });

  it("tells the bot to stop when there is no live call", async () => {
    const result = await callTool("end_call", {}, context({
      client: {
        api: async () => { throw new Error("There is no live phone call on this conversation. Do not call end_call."); },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result).toEqual({
      text: "There is no live phone call on this conversation. Do not call end_call.",
      isError: true,
    });
  });

  it("refuses an external runtime without calling the harness", async () => {
    let called = false;
    const result = await callTool("end_call", {}, context({
      externalRuntime: true,
      client: {
        api: async () => { called = true; return {}; },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(called).toBe(false);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("no live phone call");
  });
});

describe("the turn depth of a process kept across turns", () => {
  it("reads the current turn's depth on each call, and falls back to the launch depth", () => {
    const dir = mkdtempSync(join(tmpdir(), "turn-depth-"));
    try {
      const file = join(dir, "t.depth");
      writeFileSync(file, "0");
      const context = toolCallContextFromEnv({ SAGAX_TURN_DEPTH: "0", SAGAX_TURN_DEPTH_FILE: file });
      expect(context.depth).toBe(0);
      writeFileSync(file, "1");
      expect(context.depth).toBe(1);
      writeFileSync(file, "not a number");
      expect(context.depth).toBe(0);
      expect(toolCallContextFromEnv({ SAGAX_TURN_DEPTH: "2" }).depth).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// port of upstream: a model fills every optional argument with "".
describe("blank optional arguments", () => {
  it("hands work off without a blank group_id reaching the coordination route", async () => {
    const sent: unknown[] = [];
    const result = await callTool("coordinate_bots", { bot_ids: ["dev"], message: "Fix it", group_id: "", reason: "", done_when: "" }, context({
      client: {
        api: async (_path: string, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return { message: "Sent." }; },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    expect(result.isError).toBeFalsy();
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("groupId");
  });
});

// port of upstream: blank / non-string / conflicting destinations.
describe("coordinate_bots destinations", () => {
  const BASE = { bot_ids: ["bot-scout"], message: "Review the draft." };

  async function coordinate(args: Record<string, unknown>) {
    const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
    const result = await callTool("coordinate_bots", args, context({
      client: {
        api: async (path, init) => {
          calls.push({ path, body: JSON.parse(String(init?.body)) });
          return { message: "Sent." };
        },
        apiResponse: async () => ({ ok: true, status: 200, body: {} }),
      },
    }));
    return { result, calls };
  }

  it("falls back to a nonblank camelCase groupId when group_id is blank", async () => {
    const { result, calls } = await coordinate({ ...BASE, group_id: "", groupId: "room-9" });
    expect(result.isError).toBeFalsy();
    expect(calls[0]?.body.groupId).toBe("room-9");
  });

  it("falls back to a nonblank camelCase groupId when group_id is null", async () => {
    const { result, calls } = await coordinate({ ...BASE, group_id: null, groupId: "room-9" });
    expect(result.isError).toBeFalsy();
    expect(calls[0]?.body.groupId).toBe("room-9");
  });

  it("rejects a non-string group_id instead of delegating to the current room", async () => {
    const { result, calls } = await coordinate({ ...BASE, group_id: 42 });
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it("keeps snake_case group_id when both spellings are nonblank and differ", async () => {
    const { result, calls } = await coordinate({ ...BASE, group_id: "room-1", groupId: "room-9" });
    expect(result.isError).toBeFalsy();
    expect(calls[0]?.body.groupId).toBe("room-1");
  });

  it("accepts the same destination in both spellings", async () => {
    const { result, calls } = await coordinate({ ...BASE, group_id: "room-9", groupId: "room-9" });
    expect(result.isError).toBeFalsy();
    expect(calls[0]?.body.groupId).toBe("room-9");
  });
});

describe("the requests of one call of a tool", () => {
  it("name their tool to the harness, and talk with the person names none", async () => {
    const named: Array<string | undefined> = [];
    const seen = (init?: RequestInit) => { named.push(new Headers(init?.headers).get("x-sagax-agent-tool") ?? undefined); };
    const client = {
      api: async (_path: string, init?: RequestInit) => { seen(init); return {}; },
      apiResponse: async (_path: string, init?: RequestInit) => { seen(init); return { ok: true, status: 200, body: {} }; },
    };
    await callTool("list_bots", {}, context({ client }));
    expect(named.length).toBeGreaterThan(0);
    expect(new Set(named)).toEqual(new Set(["list_bots"]));
    // the end of the call the person is on is talk with them, never an operation shown to a phone line
    named.length = 0;
    await callTool("end_call", {}, context({ client })).catch(() => undefined);
    expect(named.filter(Boolean)).toEqual([]);
  });
});
