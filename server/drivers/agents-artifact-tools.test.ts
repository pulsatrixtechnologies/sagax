// #6377: Pages is the one surface for private widgets, shared pages and
// published apps. The bot's guidance must say so: an artifact is already a
// page, private, and its source and interval are the same kind of refresh a
// page proposes through a capability.
import { describe, expect, it } from "vitest";

import { ARTIFACT_TOOL_DEFINITIONS, CHOOSE_PAGE_TARGET_DEF } from "./agents-artifact-tools.ts";
import { PAGE_TOOL_DEFINITIONS } from "./agents-page-tools.ts";

const description = (name: string): string => {
  const tool = ARTIFACT_TOOL_DEFINITIONS.concat(PAGE_TOOL_DEFINITIONS as unknown as typeof ARTIFACT_TOOL_DEFINITIONS).find((entry) => entry.name === name);
  expect(tool, `${name} is in the catalog`).toBeDefined();
  return (tool as { description: string }).description;
};

describe("one surface (#6377)", () => {
  it("says an artifact is a page kept private, and its source and interval are a capability a page proposes", () => {
    const text = description("save_artifact");
    expect(text).toContain("a page kept private");
    expect(text).toContain("application/sagax-capabilities+json");
  });

  it("sends a shareable page to propose_page, not only a link", () => {
    expect(description("save_artifact")).toContain("to share a page with others through a link, use propose_page instead.");
  });

  it("names the page first when the person asked to create a page or an artifact", () => {
    expect(CHOOSE_PAGE_TARGET_DEF.description).toContain("Pages is one surface: an artifact is a page kept private");
  });
});