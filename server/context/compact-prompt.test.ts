import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  COMPACT_BOT_LAST,
  COMPACT_VOLATILE_LAST,
  COMPACT_VOLATILE_SECTIONS,
  compactBotLast,
  compactBotLastWanted,
  adoptLegacyAutoMemory,
  claudeProjectKey,
  compactMemoryDir,
  compactVolatileOrder,
  legacyClaudeAutoMemoryDir,
  parseLocalPromptMode,
  usesCompactPrompt,
  localModelPrompt,
  usesStablePrompt,
} from "./compact-prompt.ts";
import { availableTools, catalogProfileFromEnv, compactListed, compactToolsFromEnv } from "../drivers/agents-catalog.ts";
import { parseGateSearch, searchedCatalog } from "../mcp/mcp-gate-search.ts";
import { searchedToolCall, stepToolId } from "../../shared/searched-tool-call.ts";
import { compactPinsOf, emptyToolKeep, EVIDENCE_SESSIONS, foldToolSession, toolKeepVerdict } from "../tools/tool-keep.ts";
import { remoteFolderPrompt, workspaceCwdPrompt, workspaceLocationsPrompt } from "../workspace/workspace.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("usesCompactPrompt (#1276)", () => {
  it("compacts Claude Code on every model, and keeps the full tool list elsewhere", () => {
    expect(usesCompactPrompt({ driverKind: "claudeAgent", model: "omlx::local-35b" })).toBe(true);
    expect(usesCompactPrompt({ driverKind: "claudeAgent", model: "claude-sonnet-5" })).toBe(true);
    expect(usesCompactPrompt({ driverKind: "claudeAgent", model: null })).toBe(true);
    expect(usesCompactPrompt({ driverKind: "codex", model: "omlx::local-35b" })).toBe(false);
    expect(usesCompactPrompt({ driverKind: "grok", model: "grok-4.7" })).toBe(false);
    expect(usesCompactPrompt({ driverKind: "pi", model: "pi" })).toBe(false);
  });

  it("stabilizes the prefix for every engine", () => {
    expect(usesStablePrompt({})).toBe(true);
    expect(usesStablePrompt({ bot: "compact" })).toBe(true);
    expect(usesStablePrompt({ bot: "full" })).toBe(false);
    expect(usesStablePrompt({ engine: "full" })).toBe(false);
  });

  it("goes back to the whole prompt when the bot or the server says full", () => {
    expect(usesCompactPrompt({ driverKind: "claudeAgent", model: "claude-sonnet-5", bot: "full" })).toBe(false);
    expect(usesCompactPrompt({ driverKind: "claudeAgent", model: "omlx::local-35b", engine: "full" })).toBe(false);
    expect(usesCompactPrompt({ driverKind: "claudeAgent", model: "omlx::local-35b", bot: "compact" })).toBe(true);
    expect(parseLocalPromptMode("full")).toBe("full");
    expect(parseLocalPromptMode("anything")).toBeUndefined();
  });
});

describe("compact pins", () => {
  it("counts real tools only, never the directory tools", () => {
    const ids = ["mcp__px__get_ticket", "mcp__px__get_ticket", "mcp__px__search_tools", "mcp__px__call_tool", "Bash"].map((title) => stepToolId({ title }));
    expect(ids).toEqual(["px/get_ticket", "px/get_ticket", null, null, null]);
  });

  it("gives the same bytes for the same use, whatever the order of the calls", () => {
    const fold = (used: string[]) => foldToolSession(foldToolSession(emptyToolKeep(), { prompts: 1, used }), { prompts: 1, used });
    const a = fold(["px/b", "px/a"]);
    const b = fold(["px/a", "px/b"]);
    expect(JSON.stringify(compactPinsOf(toolKeepVerdict(a), a))).toBe(JSON.stringify(compactPinsOf(toolKeepVerdict(b), b)));
    expect(compactPinsOf(toolKeepVerdict(a), a).pinned.px).toEqual(["a", "b"]);
  });

  it("keeps a bot with too few sessions of its own on the default list", () => {
    let state = emptyToolKeep();
    for (let session = 1; session < EVIDENCE_SESSIONS; session++) state = foldToolSession(state, { prompts: 30, used: ["agents/ask_bot"] });
    expect(compactPinsOf(toolKeepVerdict(state), state).agents.core).toBe("default");
    state = foldToolSession(state, { prompts: 1, used: ["agents/ask_bot"] });
    expect(compactPinsOf(toolKeepVerdict(state), state).agents.core).toBe("used");
  });

  it("keeps one memory folder per bot and person, the same in every conversation", () => {
    expect(compactMemoryDir("/data", "bot-1", "Alice@Example.test")).toBe(compactMemoryDir("/data", "bot-1", "alice@example.test"));
    expect(compactMemoryDir("/data", "bot-1", "alice@example.test")).not.toBe(compactMemoryDir("/data", "bot-1", "bob@example.test"));
    expect(compactMemoryDir("/data", "bot-1", "alice@example.test")).not.toBe(compactMemoryDir("/data", "bot-2", "alice@example.test"));
  });

  it("copies the auto memory a thread already had into the compact folder", () => {
    const root = mkdtempSync(join(tmpdir(), "sagax-compact-memory-"));
    dirs.push(root);
    const cwd = "/Users/a/bot_work";
    expect(claudeProjectKey(cwd)).toBe("-Users-a-bot-work");
    const legacy = legacyClaudeAutoMemoryDir(join(root, "claude"), cwd);
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, "MEMORY.md"), "the old note\n");
    writeFileSync(join(legacy, "topic.md"), "kept\n");
    symlinkSync(join(legacy, "MEMORY.md"), join(legacy, "link.md"));
    const compact = compactMemoryDir(root, "bot-1", "ada@example.test");
    expect(adoptLegacyAutoMemory(compact, legacy).sort()).toEqual(["MEMORY.md", "topic.md"]);
    expect(readFileSync(join(compact, "MEMORY.md"), "utf8")).toBe("the old note\n");
    writeFileSync(join(compact, "MEMORY.md"), "the compact note\n");
    writeFileSync(join(legacy, "later.md"), "added\n");
    expect(adoptLegacyAutoMemory(compact, legacy).sort()).toEqual(["later.md"]);
    expect(readFileSync(join(compact, "MEMORY.md"), "utf8")).toBe("the compact note\n");
    expect(readFileSync(join(compact, "later.md"), "utf8")).toBe("added\n");
  });
});

describe("compact volatile half", () => {
  it("puts what differs between conversations last and drops nothing", () => {
    const sections = [
      { id: "files-cwd", text: "\n\ncwd" },
      { id: "model", text: "\n\nmodel" },
      { id: "recent", text: "\n\nrecent" },
      { id: "workplace", text: "\n\nworkplace" },
    ];
    const ordered = compactVolatileOrder({ volatile: sections.map((s) => s.text).join(""), volatileSections: sections, extra: 1 });
    expect(ordered.volatileSections.map((s) => s.id)).toEqual(["model", "workplace", "recent", "files-cwd"]);
    expect(ordered.volatile).toBe("\n\nmodel\n\nworkplace\n\nrecent\n\ncwd");
    expect(ordered.volatile.length).toBe(sections.map((s) => s.text).join("").length);
    expect(ordered.extra).toBe(1);
    expect(COMPACT_VOLATILE_LAST.at(-1)).toBe("files-cwd");
    expect(COMPACT_VOLATILE_SECTIONS.has("files-cwd")).toBe(true);
  });

  it("keeps every file location rule in a text that is the same for every conversation", () => {
    const one = workspaceLocationsPrompt("bot-1", "/w/bot-1/thread-a", undefined, { relativePaths: true, attachFile: true, cwdElsewhere: true });
    const two = workspaceLocationsPrompt("bot-1", "/w/bot-1/thread-b", undefined, { relativePaths: true, attachFile: true, cwdElsewhere: true });
    expect(one).toBe(two);
    expect(one).not.toContain("thread-a");
    const whole = workspaceLocationsPrompt("bot-1", "/w/bot-1/thread-a", undefined, { relativePaths: true, attachFile: true });
    // the same rules, only the folder's value moved to its own line
    expect(one.slice(one.indexOf("Each conversation"))).toBe(whole.slice(whole.indexOf("Each conversation")));
    expect(workspaceCwdPrompt("/w/bot-1/thread-a")).toContain("/w/bot-1/thread-a");
    expect(workspaceCwdPrompt(undefined)).toBe("");
    // a folder of the connected computer is named as that computer's
    expect(remoteFolderPrompt("C:\\work")).toContain('"C:\\\\work". It is a path of that computer');
    expect(remoteFolderPrompt(undefined)).toBe("");
  });
});

describe("every tool stays reachable", () => {
  it("lists or searches every agents tool, for a new bot and a known one", () => {
    const profile = catalogProfileFromEnv({});
    const tools = availableTools(profile);
    for (const core of ["default", "used"] as const) {
      const listed = tools.filter((tool) => compactListed(tool.name, { core, pinned: new Set(), coordinating: profile.coordinating }));
      const searched = tools.filter((tool) => !compactListed(tool.name, { core, pinned: new Set(), coordinating: profile.coordinating }));
      expect(listed.length + searched.length).toBe(tools.length);
      expect(new Set([...listed, ...searched].map((tool) => tool.name)).size).toBe(tools.length);
    }
  });

  it("lists the bot's own most used tools whole", () => {
    const profile = catalogProfileFromEnv({});
    const rare = availableTools(profile).find((tool) => !compactListed(tool.name, { core: "used", pinned: new Set(), coordinating: false }));
    expect(rare).toBeDefined();
    expect(compactListed(rare!.name, { core: "used", pinned: new Set([rare!.name]), coordinating: false })).toBe(true);
  });

  it("reads the compact setting, and an unreadable one falls back to the full default list", () => {
    expect(compactToolsFromEnv({})).toBeUndefined();
    expect(compactToolsFromEnv({ SAGAX_COMPACT_TOOLS: "{bad" })?.core).toBe("default");
    expect([...compactToolsFromEnv({ SAGAX_COMPACT_TOOLS: JSON.stringify({ core: "used", pinned: ["ask_bot"] }) })!.pinned]).toEqual(["ask_bot"]);
  });

  it("reads a call_tool on a searched server as the tool it runs, for approvals and activity", () => {
    const searched = new Set(["px"]);
    expect(searchedToolCall("mcp__px__call_tool", { name: "update_ticket", arguments: { id: 1 } }, searched))
      .toEqual({ name: "mcp__px__update_ticket", input: { id: 1 }, searched: true });
    // another server, or no tool named: unchanged
    expect(searchedToolCall("mcp__other__call_tool", { name: "x" }, searched).searched).toBe(false);
    expect(searchedToolCall("mcp__px__call_tool", {}, searched).searched).toBe(false);
  });

  it("searches only a big catalog, and an unreadable gate setting stops the gate", () => {
    const fail = (message: string): never => { throw new Error(message); };
    const search = parseGateSearch(JSON.stringify({ pinned: ["b", "a"] }), fail)!;
    expect(search.pinned).toEqual(["a", "b"]);
    const tool = (name: string) => ({ name, description: "d", inputSchema: { type: "object" } });
    expect(searchedCatalog([tool("a"), tool("b")], search)).toBe(false);
    expect(searchedCatalog(Array.from({ length: search.maxTools + 1 }, (_, i) => tool(`t${i}`)), search)).toBe(true);
    expect(() => parseGateSearch("{bad", fail)).toThrow();
  });
});

describe("usesCompactPrompt on a model server of this network (#5927)", () => {
  it("is on for an engine that answers a local model server, and off for the same engine in the cloud", () => {
    expect(usesCompactPrompt({ driverKind: "openai-compat", model: "small-local", localModel: true })).toBe(true);
    expect(usesCompactPrompt({ driverKind: "openai-compat", model: "small-local" })).toBe(false);
    expect(usesCompactPrompt({ driverKind: "openai-compat", model: "small-local", localModel: false })).toBe(false);
  });

  it("goes back to the whole list when the bot or the server says full", () => {
    expect(usesCompactPrompt({ driverKind: "openai-compat", localModel: true, bot: "full" })).toBe(false);
    expect(usesCompactPrompt({ driverKind: "openai-compat", localModel: true, engine: "full" })).toBe(false);
  });
});

describe("localModelPrompt (#6572)", () => {
  it.each(["grokAgent", "codex"])("shortens %s computer rows independently of the tool list", (driverKind) => {
    const input = { driverKind, model: "llamaserver::demo" };
    expect(usesCompactPrompt(input)).toBe(false);
    expect(localModelPrompt(input)).toBe(true);
    expect(localModelPrompt({ ...input, bot: "full" })).toBe(false);
    expect(localModelPrompt({ ...input, engine: "full" })).toBe(false);
    expect(localModelPrompt({ driverKind, model: "remote::demo" })).toBe(false);
  });

  it("uses local routes only on local models without a full override", () => {
    expect(localModelPrompt({ localModel: true, driverKind: "openai-compat", model: "small-local" })).toBe(true);
    expect(localModelPrompt({ driverKind: "piAgent", model: "omlx/Some-Model" })).toBe(true);
    expect(localModelPrompt({ driverKind: "claudeAgent", model: "claude-opus-4" })).toBe(false);
    expect(localModelPrompt({ driverKind: "claudeAgent", model: "omlx::local-35b" })).toBe(true);
    expect(localModelPrompt({ localModel: true, bot: "full", driverKind: "openai-compat", model: "small-local" })).toBe(false);
  });

  it("#6571: pi on the person's own server of this network leaves the guides out too, through the same compact answer", () => {
    const model = "px-own-sx-0123456789/m";
    expect(localModelPrompt({ driverKind: "piAgent", model, localModel: true })).toBe(true);
    expect(localModelPrompt({ driverKind: "piAgent", model })).toBe(false);
  });
});

describe("usesCompactPrompt on pi (#1276)", () => {
  it("is on for a pi model of a local host only", () => {
    expect(usesCompactPrompt({ driverKind: "piAgent", model: "omlx/Some-Model" })).toBe(true);
    expect(usesCompactPrompt({ driverKind: "piAgent", model: "anthropic/claude-sonnet-5" })).toBe(false);
    expect(usesCompactPrompt({ driverKind: "piAgent", model: "omlx/Some-Model", bot: "full" })).toBe(false);
  });

  it("M-20261217-007: is on for a computer's host::model row, the only form the picker gives pi for a local model", () => {
    // a local host's row on this machine and a row of the person's own computer
    for (const model of ["omlx::Some-Model", "desk8002::local-35b"]) {
      expect(usesCompactPrompt({ driverKind: "piAgent", model })).toBe(true);
      expect(localModelPrompt({ driverKind: "piAgent", model })).toBe(true);
      expect(usesCompactPrompt({ driverKind: "piAgent", model, bot: "full" })).toBe(false);
      expect(usesCompactPrompt({ driverKind: "piAgent", model, engine: "full" })).toBe(false);
    }
    // a provider that is no computer keeps the whole list
    expect(usesCompactPrompt({ driverKind: "piAgent", model: "anthropic::claude-sonnet-5" })).toBe(false);
    // other engines are unchanged: they do not mount the compact list
    expect(usesCompactPrompt({ driverKind: "codex", model: "desk8002::local-35b" })).toBe(false);
  });

  it("#6571: is on for a pi model of the person's own server on this network, off for the same provider in the cloud", () => {
    expect(usesCompactPrompt({ driverKind: "piAgent", model: "px-own-sx-0123456789/m", localModel: true })).toBe(true);
    expect(usesCompactPrompt({ driverKind: "piAgent", model: "px-own-sx-0123456789/m" })).toBe(false);
    expect(usesCompactPrompt({ driverKind: "piAgent", model: "px-own-sx-0123456789/m", localModel: true, engine: "full" })).toBe(false);
  });
});

describe("bot's own sections last on a local model", () => {
  it("moves the bot's identity, instructions and folders after what bots share, and drops nothing", () => {
    const sections = [
      { id: "misuse-policy", text: "policy." },
      { id: "persona", text: "You are Ada." },
      { id: "soul", text: "\n\nsoul" },
      { id: "shell", text: "\n\nshell" },
      { id: "files", text: "\n\nfiles" },
      { id: "memory", text: "\n\nmemory" },
    ];
    const volatileSections = [{ id: "memory", text: "\n\nmemory" }];
    const out = compactBotLast({ stable: "policy.You are Ada.\n\nsoul\n\nshell\n\nfiles", sections, volatileSections });
    expect(out.stable).toBe("policy.\n\nshell\n\nYou are Ada.\n\nsoul\n\nfiles");
    // a prompt without such sections is returned as is
    const plain = { stable: "x", sections: [{ id: "shell", text: "x" }], volatileSections: [] };
    expect(compactBotLast(plain)).toBe(plain);
  });

  it("M-20261217-007: rides the team roster with the bot's own sections, so a new bot's head is the shared one", () => {
    const sections = [
      { id: "misuse-policy", text: "policy." },
      { id: "persona", text: "You are Ada." },
      { id: "coordination", text: "\n\n[TEAM ROSTER] Ada leads Bo." },
      { id: "shell", text: "\n\nshell" },
    ];
    const out = compactBotLast({
      stable: "policy.You are Ada.\n\n[TEAM ROSTER] Ada leads Bo.\n\nshell",
      sections,
      volatileSections: [],
    });
    expect(out.stable).toBe("policy.\n\nshell\n\nYou are Ada.\n\n[TEAM ROSTER] Ada leads Bo.");
    expect(COMPACT_BOT_LAST).toContain("coordination");
  });

  it("M-20261217-007: wants the bot's sections last on every local compact turn, not only pi's", () => {
    // a chat engine on this machine's model server (#5927) and pi (#1276)
    expect(compactBotLastWanted({ compact: usesCompactPrompt({ driverKind: "openai-compat", model: "small-local", localModel: true }), driverKind: "openai-compat", model: "small-local" })).toBe(true);
    expect(compactBotLastWanted({ compact: usesCompactPrompt({ driverKind: "piAgent", model: "omlx/Some-Model" }), driverKind: "piAgent", model: "omlx/Some-Model" })).toBe(true);
    // Claude Code on a local model too; Claude Code in the cloud keeps the order as built
    expect(compactBotLastWanted({ compact: usesCompactPrompt({ driverKind: "claudeAgent", model: "omlx::local-35b" }), driverKind: "claudeAgent", model: "omlx::local-35b" })).toBe(true);
    expect(compactBotLastWanted({ compact: usesCompactPrompt({ driverKind: "claudeAgent", model: "claude-opus-4" }), driverKind: "claudeAgent", model: "claude-opus-4" })).toBe(false);
    // and never on a whole-prompt turn
    expect(compactBotLastWanted({ compact: false, driverKind: "openai-compat", model: "small-local" })).toBe(false);
  });
});
