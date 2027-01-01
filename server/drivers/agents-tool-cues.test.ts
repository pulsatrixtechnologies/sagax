import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { COLD_PROMPT_TOTAL_BUDGET } from "../context/cold-prompt-budget.ts";
import { WIDGET_PROMPT } from "../system-prompt.ts";
import { availableTools, catalogProfileFromEnv, compactToolsFromEnv, withCompactNativeDeferral } from "./agents-catalog.ts";
import { agentsListingEnv } from "./agents-listing.ts";
import { PURPOSE_MAX_CHARS, toolCues, toolPurposeLines, type CueTool } from "./agents-tool-cues.ts";

const named = (name: string, nameOnly: boolean, description = ""): CueTool => ({ name, description, nameOnly });

const SKIPPED = new Set(["start_thread", "coordinate_bots"]);

function purposeMap(block: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of block.split("\n")) {
    const split = line.indexOf(": ");
    if (split <= 0) continue;
    map.set(line.slice(0, split), line.slice(split + 2));
  }
  return map;
}

function parensBalance(text: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** Names the compact listing shows without a description. */
function deferredNames(env: NodeJS.ProcessEnv): string[] {
  const profile = catalogProfileFromEnv(env);
  const compact = compactToolsFromEnv(env);
  if (!compact) return [];
  return withCompactNativeDeferral(availableTools(profile), { pinned: compact.pinned, coordinating: profile.coordinating })
    .filter((tool) => tool._meta?.["anthropic/alwaysLoad"] === false)
    .map((tool) => tool.name);
}

function expectCovered(env: NodeJS.ProcessEnv, block: string): Map<string, string> {
  const lines = purposeMap(block);
  const missing = deferredNames(env).filter((name) => !SKIPPED.has(name) && !lines.has(name));
  expect(missing).toEqual([]);
  for (const [name, purpose] of lines) {
    expect(SKIPPED.has(name), name).toBe(false);
    expect(purpose.length, name).toBeGreaterThan(0);
    expect(purpose.length, name).toBeLessThanOrEqual(PURPOSE_MAX_CHARS);
    expect(parensBalance(purpose), `${name}: ${purpose}`).toBe(true);
  }
  expect(block).not.toMatch(/start_thread|coordinate_bots|second chat|separate thread|separate job|another conversation|never a table|instead of a table|replace a table|call unasked/i);
  // The cold-turn total is the standing prompt budget. The block fits inside
  // it because each purpose is one clause, not because later names are dropped.
  expect(Buffer.byteLength(block)).toBeLessThanOrEqual(COLD_PROMPT_TOTAL_BUDGET);
  return lines;
}

describe("a one-line purpose for a tool known only by name", () => {
  it("names the chart, the choice card, the page and the attached file", () => {
    const block = toolCues([
      named("attach_file", true),
      named("show_widget", true),
      named("ask_choice", true),
      named("propose_page", true),
      named("show_html", true),
    ]);
    expect(block).toContain("show_widget: a chart in the chat, or a choice card");
    expect(block).toContain("ask_choice: a choice card");
    expect(block).toContain("propose_page: a page");
    expect(block).toContain("show_html: a live page to look at in the chat");
    expect(block).toContain("attach_file: a file to hand over");
    expect(block.split("\n").filter(Boolean)).toHaveLength(6);
  });

  it("says a dashboard or a view is a page too, never a served file (#11717)", () => {
    const purpose = purposeMap(toolPurposeLines({ SAGAX_BOT_ID: "wren", SAGAX_DEFER_RARE_TOOLS: "1" })).get("propose_page");
    expect(purpose).toBe("a page, dashboard or view inside Sagax, rather than an HTML file served from a computer");
  });

  it("says nothing for a tool loaded with its description", () => {
    const block = toolCues([
      named("show_widget", false, "Use this for a chart."),
      named("attach_file", false),
    ]);
    expect(block).toBe("");
  });

  it("keeps a whole clause when the description is missing or longer than one purpose", () => {
    // Dropping these was the defect: a name-only tool stayed unnamed in the
    // prompt. The name itself is the purpose when no description is given.
    // Three words then cut a real clause in half ("Your pages for"). The
    // clause before the colon is the purpose, and the detail after it stays
    // on the loaded tool.
    const missing = toolCues([named("mystery_tool", true, "")]);
    expect(missing).toContain("mystery_tool: mystery tool");
    const long = purposeMap(toolCues([named(
      "list_pages",
      true,
      "Your pages for this conversation's person: id, title, state, and the source and refresh of one that refreshes itself.",
    )]));
    expect(long.get("list_pages")).toBe("Your pages for this conversation's person");
    const pages = purposeMap(toolCues([named(
      "delete_page",
      true,
      "Delete one of your pages for this conversation's person.",
    )]));
    expect(pages.get("delete_page")).toBe("Delete one of your pages for this conversation's person");
  });

  it("does not push a second chat or replace a table, and still names every other tool", () => {
    // A byte cap used to stop after the first lines, so tool_39 had no
    // purpose even though the listing still showed its name. Every name-only
    // tool keeps one clause. Refused lines stay out.
    const noise = Array.from({ length: 40 }, (_, index) => named(
      `tool_${index}`,
      true,
      "Holds a short note about the work in front of you.",
    ));
    const block = toolCues([
      named("start_thread", true, "Open a separate job in a second chat."),
      named("coordinate_bots", true, "Hand this to a separate thread."),
      named("side_chat", true, "Open a second chat for this request."),
      named("sheet", true, "Never a table. Draw a chart instead of a table."),
      ...noise,
    ]);
    const lines = purposeMap(block);
    expect(lines.size).toBe(40);
    expect(lines.get("tool_0")).toBe("Holds a short note about the work in front of you");
    expect(lines.get("tool_39")).toBe("Holds a short note about the work in front of you");
    expect(block).not.toMatch(/start_thread|coordinate_bots|second chat|separate thread|separate job|another conversation|never a table|instead of a table|replace a table|call unasked/i);
    expect(block.startsWith("\nWhat a name is for:")).toBe(true);
    for (const purpose of lines.values()) expect(purpose.length).toBeLessThanOrEqual(PURPOSE_MAX_CHARS);
  });

  it("keeps a markdown table a table", () => {
    const script = readFileSync(new URL("../../scripts/gen-widget-prompts.ts", import.meta.url), "utf8");
    expect(WIDGET_PROMPT).toContain("a markdown table only under the output style rule");
    expect(script).toContain("A markdown table in the reply, with the usual search, copy and CSV buttons. Not a widget.");
    expect(WIDGET_PROMPT).not.toMatch(/never a table/i);
  });

  it("adds the page when that tool is listed by name, and not the tools loaded whole", () => {
    const block = toolPurposeLines({ SAGAX_BOT_ID: "wren", SAGAX_DEFER_RARE_TOOLS: "1" });
    expect(block).toContain("propose_page: a page");
    expect(block).toContain("show_html: a live page to look at in the chat");
    expect(block.split("\n").some((line) => line.startsWith("show_widget:"))).toBe(false);
    expect(block.split("\n").some((line) => line.startsWith("ask_choice:"))).toBe(false);
    expect(block.split("\n").some((line) => line.startsWith("attach_file:"))).toBe(false);
    expect(block).not.toMatch(/start_thread|second chat|separate thread|never a table|call unasked/i);
    expect(toolPurposeLines({ SAGAX_BOT_ID: "wren" })).toBe("");
  });

  it("gives every deferred name on the compact listing a complete purpose", () => {
    // The listing showed 67 names and the block explained about 15. delete_page
    // had no line, and list_pages stopped at "Your pages for". Coverage is the
    // whole listing. A pin still drops only the tool it loads whole.
    const env = {
      SAGAX_BOT_ID: "wren",
      SAGAX_COMPACT_TOOLS: JSON.stringify({ core: "used", pinned: [] }),
      SAGAX_DEFER_RARE_TOOLS: "1",
    };
    const lines = expectCovered(env, toolPurposeLines(env));
    expect(deferredNames(env).length).toBeGreaterThan(60);
    expect(lines.get("list_pages")).toBe("Your pages for this conversation's person");
    expect(lines.get("delete_page")).toBe("Delete one of your pages for this conversation's person");
    expect(lines.has("show_widget")).toBe(false);
    expect(lines.has("attach_file")).toBe(false);
    expect(lines.has("start_thread")).toBe(false);
  });

  it("drops the purpose when a pin loads the tool with its description", () => {
    const env = agentsListingEnv({
      env: { SAGAX_BOT_ID: "wren" },
      driverKind: "claudeAgent",
      compact: { core: "used", pinned: ["propose_page"] },
      tools: ["ToolSearch"],
    });
    const lines = expectCovered(env, toolPurposeLines(env));
    expect(lines.has("propose_page")).toBe(false);
    expect(lines.get("list_pages")).toBe("Your pages for this conversation's person");
    expect(lines.get("delete_page")).toBe("Delete one of your pages for this conversation's person");
    expect(deferredNames(env)).not.toContain("propose_page");
  });
});
