// #10561: a SKILL.md written by hand often gives its description as a YAML
// block scalar (`>` folded, `|` literal) and its version under `metadata:`.
// Both used to reach the parser as the literal ">" and no version at all.
import { describe, expect, it } from "vitest";

import { parseSkillMd } from "./skill-md.ts";

describe("parseSkillMd block scalars and version (#10561)", () => {
  it("folds a description written with >", () => {
    const raw = ["---", "name: demo", "description: >", "  first line", "  second line", "---", "Body."].join("\n");
    const parsed = parseSkillMd(raw);
    expect(parsed).not.toHaveProperty("error");
    expect((parsed as { description: string }).description).toBe("first line second line");
  });

  it("keeps a description written with | line by line", () => {
    const raw = ["---", "name: demo", "description: |", "  only one", "---", "Body."].join("\n");
    const parsed = parseSkillMd(raw);
    expect(parsed).not.toHaveProperty("error");
    expect((parsed as { description: string }).description).toBe("only one");
  });

  it("reads metadata.version and falls back to a top-level version", () => {
    const withMetadata = ["---", "name: demo", "description: d", "metadata:", "  version: 1.2.0", "---", "Body."].join("\n");
    expect((parseSkillMd(withMetadata) as { version?: string }).version).toBe("1.2.0");
    const top = ["---", "name: demo", "description: d", "version: 0.3.1", "---", "Body."].join("\n");
    expect((parseSkillMd(top) as { version?: string }).version).toBe("0.3.1");
    const none = ["---", "name: demo", "description: d", "---", "Body."].join("\n");
    expect((parseSkillMd(none) as { version?: string }).version).toBeUndefined();
  });
});