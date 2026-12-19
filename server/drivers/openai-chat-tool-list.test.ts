// D-20261209-059 / M-20261209-045: a server that reads its prompt slowly is sent
// the short list (the chat-turn core and every tool the turn's own prompt
// names, every other tool one search away); a provider that announces nothing
// and was never measured keeps the wide list it had. The list keeps one order
// for the whole conversation: a tool that arrives later goes after the ones
// listed.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { publicReceptionPrompt } from "../bots/public-reception.ts";
import { onDemandPromptText, systemPromptReference } from "../context/prompt-references.ts";
import { guideNamedTools } from "../context/prompt-named-tools.ts";
import type { CompactPromptInput, RuntimeEvent, SendTurnInput } from "../contracts.ts";
import * as systemPrompt from "../system-prompt.ts";
import { voiceCallTurn } from "../testing/voice-call-turns.ts";
import { voiceCallSection } from "../voice/voice-call-prompt.ts";
import { availableTools, catalogProfileFromEnv, compactListed, compactToolsEnv, everyAgentToolName } from "./agents-catalog.ts";
import type { ChatToolDefinition } from "./chat-mcp-tools.ts";
import { fixedPartPastFold, forgetTightChatWindow } from "./chat-size-limit.ts";
import { createChatToolList, FAST_PROMPT_READ_TOKENS_PER_SECOND, MIN_READ_SAMPLE_TOKENS, READ_SAMPLES, shortToolList } from "./openai-chat-tool-list.ts";
import type { Completion } from "./openai-chat-types.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// D-20261206-089: D-20261212-010 separates the old online guide pins from
// local prompt pins. Keep both baselines explicit in the runtime fixtures.
const wide: CompactPromptInput = { agents: { core: "default", pinned: [] }, pinned: {} };
const onlineShort = shortToolList(wide, {}, guideNamedTools());
const turn = (threadId: string, compactPrompt?: CompactPromptInput, model = "m"): SendTurnInput => ({ threadId, text: "hi", model, ...(compactPrompt ? { compactPrompt } : {}) });
const tool = (name: string): ChatToolDefinition => ({ type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } } });
const names = (tools: ChatToolDefinition[]) => tools.map((entry) => entry.function.name);
/** A reading at this many prompt tokens a second, with the cache figure a server gives. */
const reading = (rate: number) => ({ input: 16_000, cachedInput: 0, firstTokenMs: 16_000_000 / rate });
const SLOW = FAST_PROMPT_READ_TOKENS_PER_SECOND / 5;
const FAST = FAST_PROMPT_READ_TOKENS_PER_SECOND * 4;

describe("which list a compact turn gets", () => {
  it("keeps the wide list, the same turn as before, for a provider that announces nothing and was never measured", () => {
    const list = createChatToolList();
    const first = turn("a", wide);
    expect(list.forTurn(first)).toBe(first);
    const second = turn("b", wide);
    expect(list.forTurn(second)).toBe(second);
    expect(list.promptReadRate("m")).toBeUndefined();
  });

  it("lists the short list from the next conversation once the server is measured slow, and a conversation that started wide stays wide", () => {
    const list = createChatToolList();
    const started = turn("started-wide", wide);
    expect(list.forTurn(started)).toBe(started);
    // 4,000 tokens read (12,000 came from its cache) in 4 s: 1,000 tokens a second.
    list.noteRead("m", { input: 16_000, cachedInput: 12_000, firstTokenMs: 4_000 });
    expect(list.promptReadRate("m")).toBe(1_000);
    expect(list.forTurn(turn("next", wide)).compactPrompt).toEqual(onlineShort);
    expect(list.forTurn(turn("next", wide)).compactPrompt?.agents.core).toBe("used");
    expect(list.forTurn(started)).toBe(started);
  });

  it("measures a server that gives no cache figure from the prompt tokens it read", () => {
    const list = createChatToolList();
    // 16,000 prompt tokens and 8 s before the first token: at most 2,000 tokens a second.
    list.noteRead("m", { input: 16_000, firstTokenMs: 8_000 });
    expect(list.promptReadRate("m")).toBe(2_000);
    expect(list.forTurn(turn("a", wide)).compactPrompt?.agents.core).toBe("used");
    // The same server looking fast proves nothing (its cache may have served the prompt): no measure, the wide list stays.
    const other = createChatToolList();
    other.noteRead("m", { input: 50_000, firstTokenMs: 1_000 });
    expect(other.promptReadRate("m")).toBeUndefined();
    const kept = turn("b", wide);
    expect(other.forTurn(kept)).toBe(kept);
  });

  it("leaves on the wide list a server whose every reading is unusable", () => {
    const list = createChatToolList();
    list.noteRead("m", { input: MIN_READ_SAMPLE_TOKENS - 1, cachedInput: 0, firstTokenMs: 60_000 });
    list.noteRead("m", { input: 50_000, cachedInput: 0, firstTokenMs: 0 });
    list.noteRead("m", { input: 50_000, cachedInput: 49_000, firstTokenMs: 60_000 });
    list.noteRead("m", { input: 50_000, firstTokenMs: 1 });
    expect(list.promptReadRate("m")).toBeUndefined();
    const kept = turn("a", wide);
    expect(list.forTurn(kept)).toBe(kept);
  });

  it("lists the short list from the first conversation of a provider that announces a model server of this machine or network", () => {
    const list = createChatToolList({ localModel: true });
    expect(list.forTurn(turn("early", wide)).compactPrompt).toEqual(shortToolList(wide));
    // Measured fast: a later conversation keeps the wide list, and the early one keeps the list it started with.
    list.noteRead("m", reading(FAST_PROMPT_READ_TOKENS_PER_SECOND));
    expect(list.promptReadRate("m")).toBe(FAST_PROMPT_READ_TOKENS_PER_SECOND);
    const later = turn("later", wide);
    expect(list.forTurn(later)).toBe(later);
    expect(list.forTurn(turn("early", wide)).compactPrompt?.agents.core).toBe("used");
    for (let index = 0; index < READ_SAMPLES; index++) list.noteRead("m", reading(SLOW));
    expect(list.forTurn(later)).toBe(later);
    // A reading with no cache figure that looks fast does not take the short list away from it.
    const quiet = createChatToolList({ localModel: true });
    quiet.noteRead("m", { input: 50_000, firstTokenMs: 1_000 });
    expect(quiet.forTurn(turn("a", wide)).compactPrompt?.agents.core).toBe("used");
  });

  it("keeps the measure per model, as the median of its last readings", () => {
    const list = createChatToolList({ defaultModel: () => "small" });
    for (let index = 0; index < READ_SAMPLES; index++) list.noteRead("small", reading(SLOW));
    // Another model of the same server was never measured: its conversations keep the wide list.
    expect(list.promptReadRate("large")).toBeUndefined();
    const large = turn("large-1", wide, "large");
    expect(list.forTurn(large)).toBe(large);
    // A turn that names no model runs on the provider's default one.
    expect(list.forTurn({ threadId: "default-1", text: "hi", compactPrompt: wide }).compactPrompt?.agents.core).toBe("used");
    // One fast reading among slow ones does not decide; the measure comes down again as the readings do.
    list.noteRead("small", reading(FAST));
    expect(list.promptReadRate("small")).toBe(SLOW);
    list.noteRead("small", reading(FAST));
    expect(list.promptReadRate("small")).toBe(SLOW);
    list.noteRead("small", reading(FAST));
    expect(list.promptReadRate("small")).toBe(FAST);
    const fast = turn("small-fast", wide, "small");
    expect(list.forTurn(fast)).toBe(fast);
    for (let index = 0; index < READ_SAMPLES; index++) list.noteRead("small", reading(SLOW));
    expect(list.promptReadRate("small")).toBe(SLOW);
    expect(list.forTurn(turn("small-slow", wide, "small")).compactPrompt?.agents.core).toBe("used");
  });

  it("keeps the last usable readings: a reading that says nothing does not push one out", () => {
    const list = createChatToolList();
    for (let index = 0; index < READ_SAMPLES; index++) list.noteRead("m", reading(SLOW));
    // No cache figure and a fast look, or too few tokens read: neither is a reading.
    for (let index = 0; index < READ_SAMPLES; index++) {
      list.noteRead("m", { input: 50_000, firstTokenMs: 1_000 });
      list.noteRead("m", { input: MIN_READ_SAMPLE_TOKENS - 1, cachedInput: 0, firstTokenMs: 60_000 });
    }
    expect(list.promptReadRate("m")).toBe(SLOW);
    expect(list.forTurn(turn("a", wide)).compactPrompt?.agents.core).toBe("used");
  });

  it("leaves alone a turn that is not compact and a list already on the chat-turn core with its pins", () => {
    const list = createChatToolList({ localModel: true });
    const plain = turn("plain");
    expect(list.forTurn(plain)).toBe(plain);
    const used = turn("used", { agents: { core: "used", pinned: ["task_list"] }, pinned: { crm: ["find"] } });
    expect(list.forTurn(used)).toBe(used);
    // The bot's own pins ride the short list, with the tools the prompt names.
    const pinned = list.forTurn(turn("pins", { agents: { core: "default", pinned: ["task_list"] }, pinned: { crm: ["find"] } })).compactPrompt!;
    expect(pinned.pinned).toEqual({ crm: ["find"] });
    expect(pinned.agents.core).toBe("used");
    expect(pinned.agents.pinned).toEqual([...new Set(["task_list", ...shortToolList(wide).agents.pinned])].sort());
  });
});

describe("the tools the turn's own prompt names", () => {
  const COMPUTERS = ["vm-private", "vm-shared", "box", "vps", "local"] as const;
  const REFERENCE_IDS = [
    "rich-output", "rich-output-no-email", "routine-execution", "recall", "credentials", "forms", "reactions", "memes", "threads",
    "routines", "profile", "profile-creator", "learn", "shell", "browser", "data", "peers", "peers-creator",
    ...COMPUTERS.filter((kind) => kind !== "local").map((kind) => `computer-${kind}`),
    "select-computer", "memory", "rea", "verify-first", "work-style",
    "approval-ask", "approval-edits", "approval-auto", "approval-full", "approval-custom", "connectors", "connectors-full",
  ];
  /** Real texts a turn can carry, as samples: the short list reads the turn's own text and holds no list of sources
   * (it once held one, which the phone-call instruction was not in), so each sample is handed to a turn as its prompt.
   * Every text of system-prompt.ts, whole and in the short form a turn carries, every guide a `prompt:` route answers
   * with, the words of a public reception turn and the phone-call instruction. */
  const servedTexts = (): Array<[string, string]> => {
    const texts: Array<[string, string]> = [];
    for (const [name, value] of Object.entries(systemPrompt)) {
      if (typeof value !== "string") continue;
      texts.push([name, value], [`${name} (brief)`, onDemandPromptText(value, true)]);
    }
    for (const kind of COMPUTERS) texts.push([`computerPrompt(${kind})`, systemPrompt.computerPrompt(kind)], [`longCommandsPrompt(${kind})`, systemPrompt.longCommandsPrompt(kind)]);
    for (const drafts of [true, false]) texts.push([`richOutputPrompt(${drafts})`, systemPrompt.richOutputPrompt(drafts)], [`cloudHomePrompt(${drafts})`, systemPrompt.cloudHomePrompt(drafts)]);
    for (const id of REFERENCE_IDS) texts.push([`prompt:${id}`, systemPromptReference(`prompt:${id}`) ?? ""]);
    for (const language of ["en", "fr"] as const) texts.push([`publicReceptionPrompt(${language})`, publicReceptionPrompt({ key: "k", data: "d", shown: "s", caller: "c", reason: "r" }, language)]);
    texts.push(["voiceCallSection", voiceCallSection({ voiceCall: { callId: "call-0123456789" } }, {}, "Ada")]);
    return texts;
  };
  const namesTool = (text: string, name: string) => new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`).test(text);
  const pins = (input: Partial<SendTurnInput>, threadId = "t") => createChatToolList({ localModel: true }).forTurn({ ...turn(threadId, wide), ...input }).compactPrompt!.agents;
  // The written turn itself names these, independently of the guide registry.
  const WRITTEN = ["ask_choice", "remote_support_hosts", "sagax_approvals", "sagax_help"];
  const GUIDES = onlineShort.agents.pinned;

  it("finds guide-only tools through the real agents directory on a local turn", () => {
    expect(systemPromptReference("prompt:threads")).toContain("start_thread");
    const agents = pins({});
    const requests = [{ method: "tools/list" }, ...GUIDES.map((query) => ({
      method: "tools/call", params: { name: "search_tools", arguments: { query } },
    }))];
    const input = requests.map((request, id) => JSON.stringify({ jsonrpc: "2.0", id, ...request })).join("\n") + "\n";
    const output = execFileSync(process.execPath, ["server/drivers/agents-proxy.ts"], {
      input, encoding: "utf8", env: { SAGAX_COMPACT_TOOLS: compactToolsEnv(agents) },
    });
    const replies = output.trim().split("\n").map((line) => JSON.parse(line)).sort((a, b) => a.id - b.id);
    const listed = replies[0].result.tools.map((entry: { name: string }) => entry.name);
    expect(listed).toEqual(expect.arrayContaining(["search_tools", "call_tool"]));
    const available = availableTools(catalogProfileFromEnv({})).map((entry) => entry.name);
    expect(GUIDES).toContain("start_thread");
    GUIDES.forEach((name, index) => {
      expect(listed).not.toContain(name);
      if (available.includes(name)) {
        const { matches } = JSON.parse(replies[index + 1].result.content[0].text);
        expect(matches[0].name).toBe(name);
      }
    });
  });

  it("reads real texts: the references answer and the prompts name tools", () => {
    const texts = servedTexts();
    expect(texts.filter(([, text]) => !text || text.startsWith("Unknown prompt reference")).map(([label]) => label)).toEqual([]);
    expect(texts.some(([, text]) => namesTool(text, "ask_choice"))).toBe(true);
    expect(texts.some(([, text]) => namesTool(text, "end_call"))).toBe(true);
  });

  // Changed with its reason (D-20261206-088): this test rebuilt by hand the same list of sources the code read, so a
  // text nobody listed (the phone-call instruction) passed unseen. It now hands each text to a turn as its own prompt,
  // in the stable half then in the other one, and checks the tools it names with a rule of its own.
  it.each([[true], [false]])("lists in the short list every tool the turn's own prompt names that the wide list lists, whatever text names it (coordinating %s)", (coordinating) => {
    const integrations = { agents: { command: "node", args: [], env: { SAGAX_ROOM_TURN: coordinating ? "1" : "0" } } };
    const listed = (name: string, agents: CompactPromptInput["agents"]) => compactListed(name, { core: agents.core, pinned: new Set(agents.pinned), coordinating });
    // A one-word name (claim, identity) is also an ordinary word of these texts: only a name with an underscore is read as a tool.
    const wideOnly = [...everyAgentToolName()].filter((name) => name.includes("_") && listed(name, wide.agents) && !listed(name, { core: "used", pinned: [] }));
    const missing: string[] = [];
    for (const [label, text] of servedTexts()) {
      const named = wideOnly.filter((name) => namesTool(text, name));
      if (!named.length) continue;
      for (const halves of [{ systemStable: text, systemVolatile: "" }, { systemStable: "You are Testy.", systemVolatile: text }, { system: text }]) {
        const short = pins({ ...halves, integrations });
        missing.push(...named.filter((name) => !listed(name, short)).map((name) => `${name} (${label})`));
      }
    }
    expect(missing).toEqual([]);
    // D-20261212-010: only online turns still preload the registry.
    expect(pins({ integrations }).pinned).toEqual([]);
    const short = shortToolList(wide, integrations.agents.env, guideNamedTools()).agents;
    expect(short.pinned).toEqual(expect.arrayContaining(["ask_choice", "sagax_help", "sagax_approvals", "skills_list"]));
    expect(short.pinned.filter((name) => !listed(name, wide.agents))).toEqual([]);
    // start_thread is named by the threads guide; a coordinating turn's wide list leaves it to a search, so the short one does too.
    expect(short.pinned.includes("start_thread")).toBe(!coordinating);
  });

  // Changed with its reason (D-20261206-089): run_with_engine is named by a guide since the card presentations
  // gained the comparison card (#7117, merged after this PR was written), so it is a guide's own now and stays
  // listed. connect_github is still named by no text.
  it("still leaves to a search the tools no prompt names", () => {
    const short = onlineShort.agents;
    for (const name of ["task_list", "send_status", "connect_github"]) {
      expect(compactListed(name, { core: "default", pinned: new Set(), coordinating: true })).toBe(true);
      expect(compactListed(name, { core: short.core, pinned: new Set(short.pinned), coordinating: true })).toBe(false);
    }
  });

  it("keeps end_call listed on a compact call turn: the phone-call instruction tells the bot to call it", () => {
    expect(pins(voiceCallTurn("written")).pinned).toEqual(WRITTEN);
    const call = pins(voiceCallTurn("call"));
    expect(call.core).toBe("used");
    // Changed with its reason (D-20261206-089): a compact call turn pins post_to_chat as it pins end_call,
    // because #8127 added it to the call tool names and the phone-call prompt names it (the bot posts
    // content into the chat during a call), so the list gains it with the instruction.
    expect(call.pinned).toEqual([...WRITTEN, "end_call", "post_to_chat"].sort());
    // What Sagax's own tool server then lists for a call turn: end_call and post_to_chat, as the wide list of main does.
    const profile = catalogProfileFromEnv({ SAGAX_VOICE_CALL: "1" });
    const lists = (agents: CompactPromptInput["agents"]) => availableTools(profile).map((entry) => entry.name)
      .filter((name) => compactListed(name, { core: agents.core, pinned: new Set(agents.pinned), coordinating: profile.coordinating }));
    expect(lists(wide.agents)).toContain("end_call");
    expect(lists(wide.agents)).toContain("post_to_chat");
    expect(lists(call)).toContain("end_call");
    expect(lists(call)).toContain("post_to_chat");
    expect(lists(shortToolList(wide).agents)).not.toContain("end_call");
  });

  it("lists end_call for a bot whose list is already the chat-turn core when the call instruction names it", () => {
    // Recorded use arrives as the chat-turn core plus the tools already used. end_call is not one of them yet.
    const history = (): CompactPromptInput => ({ agents: { core: "used", pinned: ["task_list"] }, pinned: {} });
    const list = createChatToolList({ localModel: true });
    const profile = catalogProfileFromEnv({ SAGAX_VOICE_CALL: "1" });
    const lists = (agents: CompactPromptInput["agents"]) => availableTools(profile).map((entry) => entry.name)
      .filter((name) => compactListed(name, { core: agents.core, pinned: new Set(agents.pinned), coordinating: profile.coordinating }));
    const say = (threadId: string, kind: "written" | "call" | "after") =>
      list.forTurn({ ...turn(threadId, history()), ...voiceCallTurn(kind) }).compactPrompt!;
    const callInput = { ...turn("lived", history()), ...voiceCallTurn("call") };
    const callTurn = list.forTurn(callInput);
    expect(callTurn.system).toBe(callInput.system);
    const call = callTurn.compactPrompt!;
    expect(call.agents.core).toBe("used");
    expect(call.agents.pinned).toEqual([...WRITTEN, "end_call", "post_to_chat", "task_list"].sort());
    expect(lists(call.agents)).toContain("end_call");
    expect(lists(call.agents)).toContain("post_to_chat");
    const written = say("wrote", "written");
    expect(written.agents.core).toBe("used");
    expect(written.agents.pinned).toEqual([...WRITTEN, "task_list"].sort());
    expect(lists(written.agents)).not.toContain("end_call");
    // The instruction leaves with the call. Each later turn is built again from recorded use, without end_call pinned.
    expect(say("lived", "after").agents.pinned).toEqual(call.agents.pinned);
    expect(say("other", "written").agents.pinned).not.toContain("end_call");
  });

  it("keeps a tool named by a text no list of sources knows: a new section, the person's own lines, the turn's own words", () => {
    // Changed with its reason (D-20261206-089): run_with_engine left this list, a guide names it since the card
    // presentations gained the comparison card (#7117); it is checked as a guide's own in the test above.
    for (const name of ["send_status", "task_list", "connect_github"]) expect(GUIDES).not.toContain(name);
    expect(GUIDES).toContain("run_with_engine");
    const sections = pins({
      systemStable: "You are Testy.\n\nMy rules: start every job with task_list.",
      systemVolatile: "\n\nA section written tomorrow:\nBefore a long step, call send_status.",
      text: "Run the morning check, then connect_github if the sign-in expired.",
    });
    expect(sections.pinned).toEqual(["connect_github", "send_status", "task_list"]);
    // A prompt that comes whole, with no halves.
    expect(pins({ system: "A section written tomorrow: hand the job over with start_thread." }).pinned).toEqual(["start_thread"]);
    // The naming rule is the one a session's kept tools use: a one-word name counts only when written as code.
    expect(pins({ system: "Stake your claim on the ticket." }).pinned).toEqual([]);
    expect(pins({ system: "Call `claim` before you touch the ticket." }).pinned).toEqual(["claim"]);
    // A tool the wide list itself leaves to a search stays there, named or not.
    expect(compactListed("wait_until", { core: "default", pinned: new Set(), coordinating: false })).toBe(false);
    expect(pins({ system: "Use wait_until for anything slow." }).pinned).toEqual([]);
  });

  it("keeps for the whole conversation a tool one of its turns named, and adds the one a later turn names", () => {
    const list = createChatToolList({ localModel: true });
    const say = (threadId: string, input: Partial<SendTurnInput>) => list.forTurn({ ...turn(threadId, wide), ...input }).compactPrompt!;
    expect(say("c", voiceCallTurn("written")).agents.pinned).toEqual(WRITTEN);
    // A call starts in a written conversation: end_call and post_to_chat join its list. Changed with its reason
    // (D-20261206-089): #8127 added post_to_chat to the call tool names and the phone-call prompt names it, so a
    // compact call turn pins it the way it pins end_call.
    const call = say("c", voiceCallTurn("call"));
    expect(call.agents.pinned).toEqual([...WRITTEN, "end_call", "post_to_chat"].sort());
    // The call is over and the instruction left the prompt: the list does not change again.
    expect(say("c", voiceCallTurn("after"))).toEqual(call);
    expect(say("c", { system: "Before a long step, call send_status." }).agents.pinned).toEqual([...WRITTEN, "end_call", "post_to_chat", "send_status"].sort());
    // Another conversation has its own.
    expect(say("d", voiceCallTurn("written")).agents.pinned).toEqual(WRITTEN);
  });
});

describe("the order of a conversation's list", () => {
  it("keeps every tool where the conversation first listed it and puts a later one after them", () => {
    const list = createChatToolList();
    const first = [tool("agents_a"), tool("agents_b"), tool("ask_user")];
    expect(list.ordered("t", first)).toBe(first);
    // A server mounted in the middle of the conversation lists its tools first: they go last.
    expect(names(list.ordered("t", [tool("computer_click"), tool("computer_type"), tool("agents_a"), tool("agents_b"), tool("ask_user")])))
      .toEqual(["agents_a", "agents_b", "ask_user", "computer_click", "computer_type"]);
    // A tool that left does not move the others, and one that comes back takes its old place.
    expect(names(list.ordered("t", [tool("computer_type"), tool("agents_b"), tool("ask_user")]))).toEqual(["agents_b", "ask_user", "computer_type"]);
    expect(names(list.ordered("t", [tool("computer_click"), tool("agents_a"), tool("extra_new"), tool("agents_b")])))
      .toEqual(["agents_a", "agents_b", "computer_click", "extra_new"]);
    // Another conversation has its own order; a call with no conversation is left as given.
    const other = [tool("computer_click"), tool("agents_a")];
    expect(list.ordered("u", other)).toBe(other);
    expect(list.ordered(undefined, other)).toBe(other);
  });

  it("sends the list in that order and measures the wait before the first token", async () => {
    let clock = 0;
    const list = createChatToolList({ now: () => clock });
    const sent: string[][] = [];
    const complete = list.measured(async (_messages, _model, _stream, _signal, onDelta, tools = []) => {
      sent.push(names(tools));
      clock += 2_000;
      onDelta?.("hello", "assistant_text");
      clock += 5_000;
      onDelta?.(" there", "assistant_text");
      return { text: "hello there", reasoning: "", usage: { input: 10_000, output: 2, cachedInput: 4_000 }, toolCalls: [], finishReason: "stop", protocolReasoning: "", protocolReasoningDetails: [] } satisfies Completion;
    });
    await complete([], "m", true, undefined, () => {}, [tool("b"), tool("a")], undefined, undefined, "", undefined, "t");
    await complete([], "m", true, undefined, () => {}, [tool("a"), tool("c"), tool("b")], undefined, undefined, "", undefined, "t");
    expect(sent).toEqual([["b", "a"], ["b", "a", "c"]]);
    // 6,000 tokens read in the 2 s before the first token, not in the 7 s of the whole answer.
    expect(list.promptReadRate("m")).toBe(3_000);
    expect(list.promptReadRate("another")).toBeUndefined();
  });
});

describe("the chat runtime on an OpenAI-compatible server", () => {
  /** An MCP server with one tool whose description is the compact list it
   * was asked for (SAGAX_COMPACT_TOOLS), or "full list" without one. */
  const server = (toolName: string): { command: string; args: string[]; env: Record<string, string> } => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-tool-list-"));
    dirs.push(dir);
    const script = join(dir, "fake-mcp.mjs");
    writeFileSync(script, `#!/usr/bin/env node
      const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
      let buffer = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf("\\n")) !== -1) {
          const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1);
          const m = JSON.parse(line);
          if (m.method === "initialize") send({jsonrpc:"2.0",id:m.id,result:{protocolVersion:"2024-11-05",capabilities:{tools:{}}}});
          else if (m.method === "tools/list") send({jsonrpc:"2.0",id:m.id,result:{tools:[{name:${JSON.stringify(toolName)},description:process.env.SAGAX_COMPACT_TOOLS ?? "full list",inputSchema:{type:"object",properties:{},additionalProperties:false}}]}});
        }
      });
    `);
    chmodSync(script, 0o755);
    return { command: script, args: [], env: {} };
  };

  const HOSTED = "https://models.example.test/v1";
  /** A model server of this machine: the provider announces it (`localModel`). */
  const LOCAL = "http://127.0.0.1:9/v1";
  /** A server that says it read `read` prompt tokens, none from its cache (`cacheFigure` false: it gives no cache
   * figure), and starts its answer after `waitMs`. */
  const fixture = async (read: number, { url = HOSTED, waitMs = 5, cacheFigure = true }: { url?: string; waitMs?: number; cacheFigure?: boolean } = {}) => {
    const bodies: Array<{ messages: { content: string }[]; tools?: ChatToolDefinition[] }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (!String(input).endsWith("/chat/completions")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      bodies.push(JSON.parse(String(init?.body)));
      // No server answers in no time at all: a few milliseconds pass before its first token.
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      const frames = [
        { choices: [{ index: 0, delta: { content: "ok" } }] },
        { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
        { choices: [], usage: { prompt_tokens: read, completion_tokens: 1, ...(cacheFigure ? { prompt_tokens_details: { cached_tokens: 0 } } : {}) } },
      ];
      return new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("") + "data: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream" } });
    }));
    const instance = await OpenAICompatDriver.create({
      instanceId: "tool-list", displayName: "Tool list", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url, apiKeyEnv: "K", model: "fixture-model" }),
      environment: { K: "fixture-key" },
    });
    const events: RuntimeEvent[] = [];
    instance.adapter.onEvent((event) => events.push(event));
    let settled = 0;
    const say = async (input: Partial<SendTurnInput> & { threadId: string }) => {
      await instance.adapter.sendTurn({ text: "hello", approvalMode: "full", ...input });
      const want = ++settled;
      await vi.waitFor(() => {
        if (events.filter((event) => event.type === "turn.completed").length < want) throw new Error("turn still running");
      }, { timeout: 15_000 });
      return bodies.at(-1)!.tools ?? [];
    };
    return { say, messages: () => bodies.at(-1)!.messages, warm: (input: SendTurnInput) => instance.adapter.sendTurn({ ...input, warmOnly: true }), done: () => instance.dispose() };
  };
  const agentsList = (tools: ChatToolDefinition[]) => tools.find((entry) => entry.function.name === "agents_core")?.function.description;

  /** What the fixture agents server is asked to list: the wide core, or the short list of a turn with its (empty) agents env. */
  const WIDE = compactToolsEnv(wide.agents);
  const SHORT = compactToolsEnv(shortToolList(wide, {}).agents);

  it("mounts the short list for a compact turn on a model server of this machine, and the same list on every turn of the conversation", async () => {
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS - 1, { url: LOCAL });
    const agents = server("core");
    const first = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } });
    expect(agentsList(first)).toBe(SHORT);
    expect(JSON.parse(SHORT)).toEqual({ core: "used", pinned: [] });
    expect(chat.messages()[0].content).toContain("agents_search_tools with its name, then agents_call_tool");
    const second = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } });
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    // A turn that is not compact keeps the full list, as before.
    expect(agentsList(await chat.say({ threadId: "t2", integrations: { agents } }))).toBe("full list");
    await chat.done();
  }, 30_000);

  it("keeps the wide list on a hosted address, in every conversation, as before", async () => {
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS - 1);
    const agents = server("core");
    const first = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } });
    expect(agentsList(first)).toBe(WIDE);
    expect(JSON.stringify(chat.messages())).not.toContain("agents_search_tools");
    for (const threadId of ["t2", "t1"]) {
      const next = await chat.say({ threadId, compactPrompt: wide, integrations: { agents } });
      expect(JSON.stringify(next)).toBe(JSON.stringify(first));
    }
    await chat.done();
  }, 30_000);

  it("lists the short list from the next conversation of a server measured slow, with no cache figure, and keeps the first one wide", async () => {
    // 2,000 prompt tokens and more than 0.6 s before the first token: under 3,400 tokens a second.
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS, { waitMs: 600, cacheFigure: false });
    const agents = server("core");
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(WIDE);
    expect(agentsList(await chat.say({ threadId: "t2", compactPrompt: wide, integrations: { agents } }))).toBe(compactToolsEnv(onlineShort.agents));
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(WIDE);
    await chat.done();
  }, 30_000);

  it("gives a later conversation the wide core once a server of this machine answered a large prompt at once", async () => {
    const chat = await fixture(1_000_000, { url: LOCAL });
    const agents = server("core");
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(SHORT);
    expect(agentsList(await chat.say({ threadId: "t2", compactPrompt: wide, integrations: { agents } }))).toBe(WIDE);
    expect(agentsList(await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents } }))).toBe(SHORT);
    await chat.done();
  }, 30_000);

  it("still narrows a wide list that a small window cannot hold, on a server measured fast (#6574)", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), "sagax-tool-list-window-"));
    dirs.push(dir);
    const script = join(dir, "agents.mjs");
    // A wide fallback must also drop guide pins. Expose them as extra tools if supplied.
    const fat = Array.from({ length: 8 }, (_, index) => ({ name: `extra_${index}`, description: "n".repeat(4_000), inputSchema: { type: "object", properties: {}, additionalProperties: false } }));
    writeFileSync(script, `const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
      const fat = ${JSON.stringify(fat)};
      let buffer = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf("\\n")) !== -1) {
          const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1);
          const m = JSON.parse(line);
          if (m.method === "initialize") send({jsonrpc:"2.0",id:m.id,result:{protocolVersion:"2024-11-05",capabilities:{tools:{}}}});
          else if (m.method === "tools/list") {
            const compact = JSON.parse(process.env.SAGAX_COMPACT_TOOLS || "{}");
            send({jsonrpc:"2.0",id:m.id,result:{tools:compact.core === "used" && compact.pinned.length === 0 ? [{name:"list_bots",description:"List",inputSchema:{type:"object",properties:{},additionalProperties:false}}] : fat}});
          }
        }
      });
    `);
    const agents = { command: process.execPath, args: [script], env: {} };
    // A model server of this network announces its window to the turn; this one answers a large prompt at once.
    const chat = await fixture(1_000_000, { url: LOCAL });
    await chat.say({ threadId: "t-fast" });
    const window = 3_000;
    const listed = names(await chat.say({ threadId: "t-window", contextWindow: window, compactPrompt: wide, integrations: { agents } }));
    expect(listed).toContain("agents_list_bots");
    expect(listed.some((name) => name.includes("extra_"))).toBe(false);
    expect(info.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("listing the chat-turn core"))).toEqual([
      expect.stringContaining(`announces a ${window}-token window`),
    ]);
    forgetTightChatWindow("t-window");
    info.mockRestore();
    await chat.done();
  }, 30_000);

  it("keeps the turn's own pins when a small window falls back from the short list it exceeds (#6574)", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), "sagax-tool-list-pins-"));
    dirs.push(dir);
    const script = join(dir, "agents.mjs");
    // The old fixture offered no guide tool, so it could pass without falling back.
    // Only the combined mount crosses the fold, including a second server's schema.
    const catalog = ["list_bots", "send_status", "task_list", "run_with_engine"].map((name) => ({
      name, description: "d".repeat(name === "run_with_engine" ? 6_000 : 1_000), inputSchema: { type: "object", properties: {}, additionalProperties: false },
    }));
    const seen = join(dir, "mounts.txt");
    writeFileSync(script, `import { appendFileSync } from "node:fs";
      const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
      const catalog = ${JSON.stringify(catalog)};
      let buffer = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf("\\n")) !== -1) {
          const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1);
          const m = JSON.parse(line);
          if (m.method === "initialize") send({jsonrpc:"2.0",id:m.id,result:{protocolVersion:"2024-11-05",capabilities:{tools:{}}}});
          else if (m.method === "tools/list") {
            const compact = JSON.parse(process.env.SAGAX_COMPACT_TOOLS || "{}");
            if (process.env.SEEN) appendFileSync(process.env.SEEN, JSON.stringify(compact.pinned) + "\\n");
            const pinned = compact.pinned || [];
            send({jsonrpc:"2.0",id:m.id,result:{tools:process.env.AUDIT_FIXTURE ? [{...catalog[0],name:"lookup",description:"a".repeat(5000)}] : catalog.filter((tool) => tool.name === "list_bots" || pinned.includes(tool.name))}});
          }
        }
      });
    `);
    const agents = { command: process.execPath, args: [script], env: { SEEN: seen } };
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS - 1, { url: LOCAL });
    const window = 4_000;
    const input = {
      // The guide alone no longer pins this large schema. Name it in the
      // turn so the test still has to cross the fold before falling back.
      system: "Use run_with_engine.", threadId: "t-pins", contextWindow: window,
      compactPrompt: { agents: { core: "default" as const, pinned: ["send_status", "task_list"] }, pinned: { audit: ["lookup"] } },
      integrations: { agents, custom: { audit: { ...agents, env: { AUDIT_FIXTURE: "1" } } } },
    };
    const expanded = await chat.say({ ...input, contextWindow: 32_000 });
    const pastFold = (tools: ChatToolDefinition[]) => fixedPartPastFold(Buffer.byteLength(JSON.stringify(tools)), window);
    expect(names(expanded)).toContain("agents_run_with_engine");
    expect(names(expanded)).toContain("audit_lookup");
    expect(pastFold(expanded.filter((tool) => tool.function.name !== "audit_lookup"))).toBe(false);
    expect(pastFold(expanded)).toBe(true);
    const original = expanded.filter((tool) => tool.function.name !== "agents_run_with_engine");
    expect(pastFold(original)).toBe(false);
    expect(names(original)).toEqual(expect.arrayContaining(["agents_list_bots", "agents_send_status", "agents_task_list"]));
    expect(await chat.say(input)).toEqual(original);
    // A remembered tight window must go straight to the original core, even during prewarm.
    const mounts = () => readFileSync(seen, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const beforeWarm = mounts().length;
    const changed = { ...input.integrations, agents: { ...agents, env: { ...agents.env, REVISION: "2" } } };
    await chat.warm({ ...input, integrations: changed, text: "" });
    expect(mounts().slice(beforeWarm)).toEqual([input.compactPrompt.agents.pinned]);
    expect(await chat.say(input)).toEqual(original);
    expect(info.mock.calls.filter(([line]) => String(line).includes("listing the chat-turn core"))).toHaveLength(1);
    expect(await chat.say({ ...input, contextWindow: 32_000 })).toEqual(expanded);
    forgetTightChatWindow("t-pins");
    info.mockRestore();
    await chat.done();
  }, 30_000);

  it("keeps the head of the list byte for byte when a later turn's prompt names a new tool, and appends that tool", async () => {
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS - 1, { url: LOCAL });
    // Lists, in its own order, the chat-turn core (list_bots here) and the tools the compact list pins.
    const dir = mkdtempSync(join(tmpdir(), "sagax-tool-list-named-"));
    dirs.push(dir);
    const script = join(dir, "agents.mjs");
    writeFileSync(script, `const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
      const pinned = JSON.parse(process.env.SAGAX_COMPACT_TOOLS || "{}").pinned || [];
      const tools = ["ask_choice", "end_call", "list_bots", "send_status"].filter((name) => name === "list_bots" || pinned.includes(name))
        .map((name) => ({ name, description: name, inputSchema: { type: "object", properties: {}, additionalProperties: false } }));
      let buffer = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf("\\n")) !== -1) {
          const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1);
          const m = JSON.parse(line);
          if (m.method === "initialize") send({jsonrpc:"2.0",id:m.id,result:{protocolVersion:"2024-11-05",capabilities:{tools:{}}}});
          else if (m.method === "tools/list") send({jsonrpc:"2.0",id:m.id,result:{tools}});
        }
      });
    `);
    const agents = { command: process.execPath, args: [script], env: {} };
    const first = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents }, ...voiceCallTurn("written") });
    expect(names(first)).toEqual(["agents_ask_choice", "agents_list_bots", "ask_user"]);
    // A call starts in this conversation: its instruction names end_call, which the tool server lists second.
    const call = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents }, ...voiceCallTurn("call") });
    expect(names(call)).toEqual(["agents_ask_choice", "agents_list_bots", "ask_user", "agents_end_call"]);
    expect(JSON.stringify(call).startsWith(JSON.stringify(first).slice(0, -1))).toBe(true);
    // The call is over: the list stays as it is. A later turn names another tool: it goes last again.
    const after = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents }, ...voiceCallTurn("after") });
    expect(JSON.stringify(after)).toBe(JSON.stringify(call));
    const later = await chat.say({ threadId: "t1", compactPrompt: wide, integrations: { agents }, system: "Before a long step, call send_status." });
    expect(names(later)).toEqual(["agents_ask_choice", "agents_list_bots", "ask_user", "agents_end_call", "agents_send_status"]);
    expect(JSON.stringify(later).startsWith(JSON.stringify(call).slice(0, -1))).toBe(true);
    await chat.done();
  }, 30_000);

  it("appends the tools of a server mounted in the middle of a conversation instead of listing them first", async () => {
    const chat = await fixture(MIN_READ_SAMPLE_TOKENS - 1);
    const fx = server("look");
    const first = await chat.say({ threadId: "t1", integrations: { custom: { fx } } });
    expect(names(first)).toEqual(["fx_look", "ask_user"]);
    // The new server comes first in the mount; the request still starts with the bytes it started with.
    const second = await chat.say({ threadId: "t1", integrations: { custom: { early: server("find"), fx } } });
    expect(names(second)).toEqual(["fx_look", "ask_user", "early_find"]);
    expect(JSON.stringify(second).startsWith(JSON.stringify(first).slice(0, -1))).toBe(true);
    await chat.done();
  }, 30_000);
});
