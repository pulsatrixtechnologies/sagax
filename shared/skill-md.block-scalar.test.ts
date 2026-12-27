// #10561: a SKILL.md written by hand often gives its description as a YAML
// block scalar (`>` folded, `|` literal) and its version under `metadata:`.
// Both used to reach the parser as the literal ">" and no version at all.
import YAML from "yaml";
import { describe, expect, it } from "vitest";

import { parseSkillMd, readSkillFrontmatter } from "./skill-md.ts";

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

describe("block scalars are one line and keep their breaks (#10561 review)", () => {
  const front = (lines: string[]) => readSkillFrontmatter(["---", "name: demo", ...lines, "---", "Body."].join("\n"))!.fields;
  const parsed = (lines: string[]) => parseSkillMd(["---", "name: demo", ...lines, "---", "Body."].join("\n")) as Record<string, string | undefined>;

  it("keeps the parsed description on one line whatever the frontmatter wrote", () => {
    expect(parsed(["description: >", "  a", "  b"]).description).toBe("a b");
    expect(parsed(["description: |", "  a", "  b"]).description).toBe("a b");
    expect(parsed(["description: >", "  a", "", "  b"]).description).toBe("a b");
  });

  it("trims a license or compatibility written as a block", () => {
    const value = parsed(["description: d", "license: |", "  MIT", "compatibility: >", "  one", "  two"]);
    expect(value.license).toBe("MIT");
    expect(value.compatibility).toBe("one two");
  });

  it("refuses a version carrying control or direction characters", () => {
    for (const bad of ["1.0\u0007", "1.0\u001b[31m", "1.0\u202e.exe", "1.0\u200b"]) {
      const raw = ["---", "name: demo", "description: d", "metadata:", `  version: "${bad}"`, "---", "Body."].join("\n");
      const withVersion = parseSkillMd(raw) as { version?: string };
      expect(withVersion.version, JSON.stringify(bad)).toBeUndefined();
    }
    const good = parseSkillMd(["---", "name: demo", "description: d", "metadata:", '  version: "1.2.0-rc1+build.3"', "---", "Body."].join("\n")) as { version?: string };
    expect(good.version).toBe("1.2.0-rc1+build.3");
  });

  it("keeps a 64-character version and drops a longer one", () => {
    const version = "a".repeat(64);
    expect(parsed(["description: d", `version: ${version}`]).version).toBe(version);
    expect(parsed(["description: d", `version: ${version}b`]).version).toBeUndefined();
  });

  it.each([">-", "|-"])("strips trailing breaks with %s", (header) => {
    expect(front([`description: ${header}`, "  text", ""]).description).toBe("text");
  });

  it("folds a > block the way the yaml package does", () => {
    const cases: string[][] = [
      ["  Example:", "    run one", "    run two", "  End."],
      ["  a", "", "  b"],
      ["  a", "", "    b"],
      ["  a", "  \tb", "  c"],
      ["   "],
      ["  a", "    b", "", "  c"],
      ["  a", "    b", "    c", "  d"],
      ["  a", "  b"],
      ["  a", "  b", ""],
      ["  a", "", "", "  c"],
    ];
    for (const lines of cases) {
      const mine = front(["description: >", ...lines]).description;
      const reference = YAML.parse(`description: >\n${lines.join("\n")}\n`).description;
      expect.soft(mine, lines.join(" | ")).toBe(reference);
    }
  });
});