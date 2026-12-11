// One model, the page (D-20261209-036, D-20261210-009, M-20261210-003; it follows #6377,
// "Pages is the one surface"). What the bot is told: a request for an app, a
// page or an artifact is a Sagax page, made with propose_page, a private
// refresh included (source, interval_seconds). save_artifact, update_artifact,
// list_artifacts and delete_artifact left the list: never listed, still
// callable, answering with pages. A Claude artifact only when the person asks
// for one by name. Nothing is chosen first.
import { describe, expect, it } from "vitest";

import { ARTIFACT_TOOL_DEFINITIONS, CHOOSE_PAGE_TARGET_TOOL, RETIRED_ARTIFACT_TOOLS } from "./agents-artifact-tools.ts";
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
const definedNames = new Set(ARTIFACT_TOOL_DEFINITIONS.concat(PAGE_TOOL_DEFINITIONS as unknown as typeof ARTIFACT_TOOL_DEFINITIONS).map((entry) => entry.name));

describe("one model, the page (D-20261209-036)", () => {
  it("makes propose_page the tool for an app, a page or an artifact, private until shared or published", () => {
    const text = description("propose_page");
    expect(text).toContain("the Sagax page for any app, page or artifact asked for");
    expect(text).toContain("private until the person shares or publishes it");
  });

  // M-20261210-003 (this case asserted save_artifact still listed, teaching a
  // private refresh the page could not do): the four artifact tools left the
  // list. A private refresh is propose_page with source and interval_seconds.
  // The old names stay callable wherever their page tool is offered, and a
  // call answers with a page (agents-call-artifacts.ts).
  it("teaches a private refresh on propose_page, the artifact tools having left the list", () => {
    const text = description("propose_page");
    expect(text).toContain("To refresh it from a source while private (html): source, interval_seconds.");
    expect(text).toContain("private until the person shares or publishes it");
    for (const name of RETIRED_ARTIFACT_TOOLS) expect(definedNames.has(name), `${name} left the list`).toBe(false);
    expect(RETIRED_AGENT_TOOLS.save_artifact).toBe("propose_page");
    expect(RETIRED_AGENT_TOOLS.update_artifact).toBe("propose_page");
    expect(RETIRED_AGENT_TOOLS.list_artifacts).toBe("list_pages");
    expect(RETIRED_AGENT_TOOLS.delete_artifact).toBe("delete_page");
    const direct = listed({}).map((tool) => tool.name);
    const external = listed({ SAGAX_EXTERNAL_RUNTIME: "1" }).map((tool) => tool.name);
    for (const name of RETIRED_ARTIFACT_TOOLS) {
      expect(direct, name).not.toContain(name);
      expect(retiredAgentToolCallable(name, (offered) => direct.includes(offered)), name).toBe(true);
      expect(retiredAgentToolCallable(name, (offered) => external.includes(offered)), name).toBe(false);
    }
  });

  // M-20261210-003 (this case read the four artifact descriptions): those
  // names left the list, so they teach nothing. The page tools that took
  // their place still never name an artifact as a second Sagax object.
  it("never teaches an artifact as a second kind of Sagax object, or a place called Artifacts", () => {
    for (const name of ["propose_page", "list_pages", "delete_page"]) {
      expect(description(name), name).not.toMatch(/as an artifact|your artifacts|under Artifacts|Files tab|Sagax artifact|sagax_artifact/);
    }
    expect(RICH_OUTPUT_PROMPT).not.toMatch(/sagax_artifact|Sagax artifact|choose_page_target/);
  });

  // M-20261210-003 (this case asserted a room has no propose_page, and that
  // its save_artifact text does not name one): a room offers propose_page.
  // The four artifact tools stay off the list. A room is still not sent to a
  // tool it lacks: page_comments, page_records, show_html and update_html
  // stay absent, and the room's propose_page text does not name page_comments.
  it("offers propose_page in a room and does not send the room to a tool it lacks", () => {
    const room = listed({ SAGAX_ROOM_TURN: "1", SAGAX_GROUP_TURN: "1" });
    const names = room.map((tool) => tool.name);
    expect(names).toContain("propose_page");
    for (const name of RETIRED_ARTIFACT_TOOLS) expect(names, name).not.toContain(name);
    for (const name of ["page_comments", "page_records", "show_html", "update_html"]) expect(names, name).not.toContain(name);
    const page = room.find((tool) => tool.name === "propose_page");
    expect(page?.description).toContain("In a room: html only, private to whoever asked.");
    expect(page?.description).not.toContain("page_comments");
    expect(page?.description).not.toContain("Not in rooms.");
    for (const name of RETIRED_ARTIFACT_TOOLS) {
      expect(retiredAgentToolCallable(name, (offered) => names.includes(offered)), name).toBe(true);
    }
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

  // M-20261210-003 (this case expected a room to refuse the old name, because
  // a room had no page tool): a room offers propose_page, so the old name
  // stays callable there. An external runtime still offers no page tool, so
  // the old name stays refused there.
  it("stays callable where the page tool is offered, and only there", () => {
    expect(RETIRED_AGENT_TOOLS[CHOOSE_PAGE_TARGET_TOOL]).toBe("propose_page");
    const offered = (env: Record<string, string>) => {
      const names = new Set(listed(env).map((tool) => tool.name));
      return retiredAgentToolCallable(CHOOSE_PAGE_TARGET_TOOL, (name) => names.has(name));
    };
    expect(offered({})).toBe(true);
    expect(offered({ SAGAX_ROOM_TURN: "1", SAGAX_GROUP_TURN: "1" })).toBe(true);
    expect(offered({ SAGAX_EXTERNAL_RUNTIME: "1" })).toBe(false);
    expect(retiredAgentToolCallable("no_such_tool", () => true)).toBe(false);
  });
});
