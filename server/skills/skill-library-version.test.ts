// #10561: a library skill's `metadata.version` (or top-level `version`) is
// kept on the entry and shown in the listing; before, it was parsed away and
// the Plugins list could never display a version for an imported skill.
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { installLibrarySkill, listLibrarySkills } from "./skill-library.ts";

const roots: string[] = [];
const tempRoot = () => {
  const root = mkdtempSync(join(tmpdir(), "sagax-skill-version-"));
  roots.push(root);
  return root;
};

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("library skill version (#10561)", () => {
  it("keeps and shows metadata.version, folded description included", () => {
    const root = tempRoot();
    const instructions = ["---", "name: weekly-recap", "description: >", "  Friday recap", "  of the week", "metadata:", "  version: 1.2.0", "---", "Body."].join("\n");
    const installed = installLibrarySkill({ name: "weekly-recap", instructions, source: "local-import", root });
    expect(installed).not.toHaveProperty("error");
    const [listing] = listLibrarySkills(root);
    expect(listing.description).toBe("Friday recap of the week");
    expect(listing.version).toBe("1.2.0");
  });

  it("leaves the version out when the skill has none", () => {
    const root = tempRoot();
    const instructions = "---\nname: plain-skill\ndescription: No version\n---\nBody.\n";
    expect(installLibrarySkill({ name: "plain-skill", instructions, source: "local-import", root })).not.toHaveProperty("error");
    expect(listLibrarySkills(root)[0].version).toBeUndefined();
  });
});