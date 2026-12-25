// #9938: contributor rules name the labels, the milestones and the two
// product boards, and every issue template sets one type label. Listed beside
// the AGENTS.md guard so a pull request cannot drop either line.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** The type set written in docs/code/repository.md. Exactly one per issue. */
const TYPE_LABELS = ["feature", "bug", "regression", "security", "tech-debt", "docs", "infra"];

function section(text: string, heading: string): string {
  const start = text.indexOf(`## ${heading}\n`);
  if (start < 0) return "";
  const body = text.slice(start + heading.length + 4);
  const next = body.search(/\n## /);
  return next < 0 ? body : body.slice(0, next);
}

describe("issue tracking rules (#9938)", () => {
  const repository = readFileSync(join(root, "docs/code/repository.md"), "utf8").replace(/\r\n/g, "\n");
  const rules = section(repository, "Issues, labels, milestones");

  it("describes the two product boards and says they are kept up to date", () => {
    expect(rules).toContain("Two project boards are kept up to date, one per product: `Sagax` and `Perspicax`.");
    expect(rules).toContain("every Perspicax issue labelled `product:sagax`");
  });

  it("sets exactly one type label on every issue template", () => {
    const dir = join(root, ".github/ISSUE_TEMPLATE");
    const files = readdirSync(dir).filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const line = readFileSync(join(dir, name), "utf8").split("\n").find((row) => row.startsWith("labels:"));
      const labels = [...(line ?? "").matchAll(/[A-Za-z0-9:-]+/g)].map((hit) => hit[0]).filter((word) => word !== "labels");
      const types = labels.filter((label) => TYPE_LABELS.includes(label));
      expect(types, `${name} (${labels.join(", ") || "no labels"})`).toEqual([expect.any(String)]);
      expect(types, name).toHaveLength(1);
    }
  });
});
