// #4527 lot C: what a typical product bot's kept listing puts on the wire,
// per engine family, against the whole list it replaced. The bot's own use
// decides (server/tools/tool-keep.ts): six conversations that used a
// product bot's usual tools and none of the rest, read with the system
// prompt a chat turn carries (a tool the prompt names stays listed). The
// numbers are measured from the real proxy process, as
// agents-catalog-wire.test.ts measures the whole list.
//
// A change on purpose: move KEPT_BASELINE by hand (the 2% band below fails
// both ways, so a saving cannot creep back either).
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import { waitForExit } from "../testing/cleanup.ts";
import { availableTools, catalogProfileFromEnv, keptToolsEnv } from "./agents-catalog.ts";
import { emptyToolKeep, foldToolSession, toolKeepVerdict } from "../tools/tool-keep.ts";
import {
  computerPrompt, CREDENTIAL_PROMPT, LEARN_PROMPT, PROFILE_PROMPT, REACTION_PROMPT, richOutputPrompt, ROUTINE_PROMPT, THREADS_PROMPT,
  WIDGET_APPROVAL_PROMPT, WIDGET_PROMPT,
} from "../system-prompt.ts";
import { approvalLevelPrompt } from "../approvals/approval-level-prompt.ts";
import { SESSION_SEARCH_SYSTEM_PROMPT } from "../workspace/workspace.ts";
import { peerRosterSystemPrompt } from "../peers/peer-roster.ts";

const PROXY = join(dirname(fileURLToPath(import.meta.url)), "agents-proxy.ts");
const RPC_PREFIX = '{"jsonrpc":"2.0","id":1,"result":';

/** A Primary Bot's direct chat (the "direct" profile of the goldens). */
const DIRECT = { SAGAX_ROOM_TURN: "0", SAGAX_GROUP_TURN: "0", SAGAX_OWN_THREAD_CREATION: "0", SAGAX_SKILL_AUTHORING_ENABLED: "0", SAGAX_SHARED_COMPUTERS_ENABLED: "0", SAGAX_VOICE_NOTES: "0", SAGAX_CHIEF_OF_STAFF: "1" };

/** What a product bot (a connector's records, cards, files, memory) calls. */
const TYPICAL_USED = [
  "connectors", "call_connector", "show_widget", "update_widget", "attach_file", "ask_choice", "tool_result_read",
  "memory_update", "memory_log", "session_search", "list_routines", "run_routine",
].map((tool) => `agents/${tool}`);

/** The texts a chat turn's system prompt always carries that name tools. */
const CHAT_PROMPT = [
  computerPrompt("vm-private"), approvalLevelPrompt("auto"), peerRosterSystemPrompt([{ id: "wren", name: "Wren", title: "Records" }], true),
  CREDENTIAL_PROMPT, THREADS_PROMPT, WIDGET_PROMPT, WIDGET_APPROVAL_PROMPT, REACTION_PROMPT, SESSION_SEARCH_SYSTEM_PROMPT, ROUTINE_PROMPT,
  PROFILE_PROMPT, LEARN_PROMPT, richOutputPrompt(),
];

/** The tools that bot's sessions leave out, as the rule decides them. */
function typicalLeftOut(): string[] {
  const offered = availableTools(catalogProfileFromEnv({ SAGAX_BOT_ID: "bot-golden", ...DIRECT })).map((tool) => `agents/${tool.name}`);
  let state = emptyToolKeep();
  for (let n = 0; n < 6; n++) state = foldToolSession(state, { prompts: 3, used: TYPICAL_USED, offered });
  return toolKeepVerdict(state, { namedText: CHAT_PROMPT }).leftOut.map((id) => id.slice("agents/".length));
}

async function wireBytes(env: Record<string, string>): Promise<{ bytes: number; names: string[] }> {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("SAGAX_")));
  const child = spawn(process.execPath, [PROXY], {
    env: { ...inherited, SAGAX_HARNESS_URL: "http://127.0.0.1:9", SAGAX_BOT_ID: "bot-golden", SAGAX_THREAD_ID: "thread-golden", SAGAX_COMMS_TOKEN: "unused", SAGAX_TURN_DEPTH: "0", SAGAX_CATALOG_BRIDGE: "0", ...DIRECT, ...env },
    stdio: ["pipe", "pipe", "inherit"],
  });
  try {
    const line = await new Promise<string>((resolve, reject) => {
      let buffer = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        buffer += chunk;
        const newline = buffer.indexOf("\n");
        if (newline !== -1) resolve(buffer.slice(0, newline));
      });
      child.on("error", reject);
      child.on("exit", (code) => reject(new Error(`agents proxy exited (${code}) before answering tools/list`)));
      child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
    });
    const wire = line.slice(RPC_PREFIX.length, -1);
    return { bytes: Buffer.byteLength(wire, "utf8"), names: (JSON.parse(wire) as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name) };
  } finally {
    await waitForExit(child, { signal: "SIGTERM" });
  }
}

/** Bytes of agents tool definitions per model request, measured 2026-12-10:
 * 60 tools left out. The tools the chat prompt names (threads, pages,
 * routines, profile, skills) stay listed by the rule, so the saving is
 * about 46 KB (about 12,000 tokens) per request, not the whole rare set.
 * Baseline moved on purpose twice. #6339 (coding session tools) grew the
 * whole list (+2,998 bytes) past the 2% band of 2026-11-28. #7166 (one
 * destination, the page: choose_page_target left the list, the chat prompt
 * stopped naming save_artifact, page_records joined and stays one search
 * away) shrank the kept listing past the -2% band. Measured wire, so that
 * saving cannot creep back: plain 107,726 before and 60,549 after (was
 * 107,981 and 63,018); merged 105,503 before and 60,542 after (was 105,758
 * and 63,011). The 2% band is unchanged. */
const KEPT_BASELINE = {
  // M-20261210-003: the four artifact tools left the list (still callable),
  // propose_page takes a source and list_pages, delete_page join: each
  // "before" down to its measured wire, as the wire test's BUDGET_BASELINE.
  // Each "after" stays (measured 61,171 and 61,164, inside its 2% band).
  // #9743: list_org_members joins the whole list: each "before" to its
  // measured wire; it is left out when unused, so each "after" stays.
  // #11215: the chat prompt sends work rules to rules_update, so that tool
  // stays listed (+1,138): each "after" to its measured wire.
  // ACP engines, Muse Code, Pi on a cloud model, the chat-completions engines
  plain: { before: 107802, after: 62833 },
  // Codex: each family of what it lists is one tool
  merged: { before: 106617, after: 62695 },
} as const;

let leftOut: string[] = [];
const measured: Record<"plain" | "merged", { before: number; after: number; afterNames: string[] }> = {} as never;

beforeAll(async () => {
  leftOut = typicalLeftOut();
  const [plainBefore, plainAfter, mergedBefore, mergedAfter] = await Promise.all([
    wireBytes({}),
    wireBytes({ SAGAX_COMPACT_TOOLS: keptToolsEnv(leftOut) }),
    wireBytes({ SAGAX_MERGED_TOOLS: "1" }),
    wireBytes({ SAGAX_MERGED_TOOLS: "1", SAGAX_COMPACT_TOOLS: keptToolsEnv(leftOut) }),
  ]);
  measured.plain = { before: plainBefore.bytes, after: plainAfter.bytes, afterNames: plainAfter.names };
  measured.merged = { before: mergedBefore.bytes, after: mergedAfter.bytes, afterNames: mergedAfter.names };
  console.log([
    "#4527 kept listing, a typical product bot (direct chat), bytes of agents tool definitions per request:",
    `  left out: ${leftOut.length} tools`,
    `  plain (ACP, Muse Code, Pi cloud, chat engines): ${measured.plain.before} -> ${measured.plain.after} (saved ${measured.plain.before - measured.plain.after})`,
    `  merged (Codex): ${measured.merged.before} -> ${measured.merged.after} (saved ${measured.merged.before - measured.merged.after})`,
    `  listed: ${measured.plain.afterNames.join(", ")}`,
  ].join("\n"));
}, 60_000);

describe("#4527 kept listing, wire size of a typical product bot", () => {
  it("leaves out the tools it never used, never the core, approvals, memory or what the prompt names", () => {
    expect(leftOut.length).toBeGreaterThan(20);
    for (const kept of ["list_bots", "ask_choice", "memory_update", "connectors", "call_connector", "sagax_approvals", "search_tools", "call_tool"]) {
      expect(leftOut, kept).not.toContain(kept);
    }
    expect(measured.plain.afterNames).toEqual(expect.arrayContaining(["search_tools", "describe_tool", "call_tool"]));
    for (const name of leftOut) expect(measured.plain.afterNames).not.toContain(name);
  });

  it.each(["plain", "merged"] as const)("%s: before and after stay within 2% of their baseline", (family) => {
    const baseline = KEPT_BASELINE[family];
    for (const side of ["before", "after"] as const) {
      const actual = measured[family][side];
      expect(actual, `${family} ${side}: move KEPT_BASELINE to ${actual} on purpose`).toBeLessThanOrEqual(Math.floor(baseline[side] * 1.02));
      expect(actual, `${family} ${side}: move KEPT_BASELINE to ${actual} so the saving cannot creep back`).toBeGreaterThanOrEqual(Math.ceil(baseline[side] * 0.98));
    }
  });

  // #6443: the band must fail the moment the wire moves past it, both ways,
  // so an inter-batch catalog growth cannot pass unnoticed. The state that
  // caused the regression: a merge grew the whole list (+2,998 bytes, the
  // coding session tools) without moving KEPT_BASELINE, and both families
  // failed their "before". Same growth replayed on the fixed baseline must
  // fail the upper bound and nothing else.
  it("the 2% band fails when the wire moves past it, both ways", () => {
    for (const family of ["plain", "merged"] as const) {
      const baseline = KEPT_BASELINE[family];
      for (const side of ["before", "after"] as const) {
        const at = (value: number) => value <= Math.floor(baseline[side] * 1.02) && value >= Math.ceil(baseline[side] * 0.98);
        expect(at(measured[family][side]), `${family} ${side}: measured value inside its own band`).toBe(true);
        expect(at(Math.floor(baseline[side] * 1.02) + 1), `${family} ${side}: growth past +2% fails`).toBe(false);
        expect(at(Math.ceil(baseline[side] * 0.98) - 1), `${family} ${side}: saving past -2% fails`).toBe(false);
        expect(at(Math.floor(baseline[side] * 1.02)), `${family} ${side}: +2% exactly still passes`).toBe(true);
        expect(at(Math.ceil(baseline[side] * 0.98)), `${family} ${side}: -2% exactly still passes`).toBe(true);
      }
    }
  });
});
