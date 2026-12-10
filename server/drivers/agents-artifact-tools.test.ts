// One model, the page (D-20261209-036, D-20261210-009; it follows #6377,
// "Pages is the one surface"). What the bot is told: a request for an app, a
// page or an artifact is a Sagax page, made with propose_page; the artifact
// tools stay for a private page that refreshes itself; a Claude artifact
// only when the person asks for one by name; nothing is chosen first.
import { describe, expect, it } from "vitest";

import { ARTIFACT_TOOL_DEFINITIONS, CHOOSE_PAGE_TARGET_TOOL } from "./agents-artifact-tools.ts";
import { availableTools, catalogProfileFromEnv } from "./agents-catalog.ts";
import { PAGE_TOOL_DEFINITIONS } from "./agents-page-tools.ts";
import { PAGE_TARGET_PROMPT, RICH_OUTPUT_PROMPT } from "../system-prompt.ts";
import { RETIRED_AGENT_TOOLS, retiredAgentToolCallable } from "../../shared/agent-tool-renames.ts";

const description = (name: string): string => {
  const tool = ARTIFACT_TOOL_DEFINITIONS.concat(PAGE_TOOL_DEFINITIONS as unknown as typeof ARTIFACT_TOOL_DEFINITIONS).find((entry) => entry.name === name);
  expect(tool, `${name} is in the catalog`).toBeDefined();
  return (tool as { description: string }).description;
};
const listed = (env: Record<string, string>) => availableTools(catalogProfileFromEnv({ SAGAX_BOT_ID: "bot-sample", ...env })) as Array<{ name: string; description: string }>;

describe("one model, the page (D-20261209-036)", () => {
  it("makes propose_page the tool for an app, a page or an artifact, private until shared or published", () => {
    const text = description("propose_page");
    expect(text).toContain("the Sagax page for any app, page or artifact asked for");
    expect(text).toContain("private until the person shares or publishes it");
  });

  it("keeps save_artifact for the one thing a page does not do yet: its own refresh while private", () => {
    const text = description("save_artifact");
    expect(text).toContain("a Sagax page that refreshes itself, kept private for the person");
    expect(text).toContain("application/sagax-capabilities+json");
    expect(text).toContain("Only for that refresh: any other app, page or artifact they ask for is propose_page.");
    for (const name of ["update_artifact", "list_artifacts", "delete_artifact"]) expect(description(name)).toMatch(/page|pages/);
  });

  it("never teaches an artifact as a second kind of Sagax object, or a place called Artifacts", () => {
    for (const name of ["save_artifact", "update_artifact", "list_artifacts", "delete_artifact", "propose_page"]) {
      expect(description(name), name).not.toMatch(/as an artifact|your artifacts|under Artifacts|Files tab|Sagax artifact|sagax_artifact/);
    }
    expect(RICH_OUTPUT_PROMPT).not.toMatch(/sagax_artifact|Sagax artifact|choose_page_target/);
  });

  it("does not send a room, which has no page tool, to a tool it lacks", () => {
    const room = listed({ SAGAX_ROOM_TURN: "1", SAGAX_GROUP_TURN: "1" });
    expect(room.map((tool) => tool.name)).not.toContain("propose_page");
    expect(room.find((tool) => tool.name === "save_artifact")!.description).not.toContain("propose_page");
  });

  it("makes a Claude artifact only when the person asks for one by name", () => {
    expect(description("claude_artifact")).toMatch(/^Only when the person asks for a Claude artifact by name\./);
    expect(PAGE_TARGET_PROMPT).toContain("Make a Claude artifact (claude_artifact) only when they ask for a Claude artifact by name; when it cannot be made, tell them why.");
  });

  it("tells the bot to make a Sagax page at once, with no choice first", () => {
    expect(PAGE_TARGET_PROMPT).toContain("When the person asks for an app, a page or an artifact, they mean the same thing: make a Sagax page with propose_page at once, never asking which surface.");
    expect(PAGE_TARGET_PROMPT).toContain("It stays private until they share or publish it");
    expect(PAGE_TARGET_PROMPT).not.toMatch(/choose_page_target|save_artifact/);
    // #2717: a design still goes to propose_page, never the engine's own Artifact tool
    expect(PAGE_TARGET_PROMPT).toContain("call propose_page with kind design at once");
    expect(RICH_OUTPUT_PROMPT).toContain(PAGE_TARGET_PROMPT);
  });
});

describe("choose_page_target left the list and still answers", () => {
  it("is in no tool list any more", () => {
    const turns: Array<Record<string, string>> = [{}, { SAGAX_CHIEF_OF_STAFF: "1" }, { SAGAX_ROOM_TURN: "1", SAGAX_GROUP_TURN: "1" }, { SAGAX_EXTERNAL_RUNTIME: "1" }];
    for (const env of turns) {
      expect(listed(env).map((tool) => tool.name)).not.toContain(CHOOSE_PAGE_TARGET_TOOL);
    }
    for (const tool of listed({ SAGAX_CHIEF_OF_STAFF: "1" })) expect(tool.description, tool.name).not.toContain(CHOOSE_PAGE_TARGET_TOOL);
  });

  it("stays callable where the page tool is offered, and only there", () => {
    expect(RETIRED_AGENT_TOOLS[CHOOSE_PAGE_TARGET_TOOL]).toBe("propose_page");
    const offered = (env: Record<string, string>) => {
      const names = new Set(listed(env).map((tool) => tool.name));
      return retiredAgentToolCallable(CHOOSE_PAGE_TARGET_TOOL, (name) => names.has(name));
    };
    expect(offered({})).toBe(true);
    expect(offered({ SAGAX_ROOM_TURN: "1", SAGAX_GROUP_TURN: "1" })).toBe(false);
    expect(offered({ SAGAX_EXTERNAL_RUNTIME: "1" })).toBe(false);
    expect(retiredAgentToolCallable("no_such_tool", () => true)).toBe(false);
  });
});
