// claude_artifact `file` publishes a file of the bot's workspace through the
// speaker's own claude.ai account. A project's folder of that workspace
// (M-20261216-012) is shut wherever the conversation's verdict says so.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createClaudeArtifactWorkspaceFile } from "./claudeArtifactWorkspaceFile.ts";

const dir = mkdtempSync(join(tmpdir(), "claude-artifact-file-"));
const workspace = join(dir, "workspace");
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeAll(() => {
  mkdirSync(join(workspace, "projects", "p-nimbus", "files"), { recursive: true });
  writeFileSync(join(workspace, "projects", "p-nimbus", "files", "brief.html"), "<p>Nimbus</p>");
  writeFileSync(join(workspace, "page.html"), "<p>page</p>");
  symlinkSync(join(workspace, "projects", "p-nimbus", "files", "brief.html"), join(workspace, "brief-link.html"));
});

function resolver(closed: string[]) {
  const closedProjectsForThread = vi.fn(() => closed);
  const resolve = createClaudeArtifactWorkspaceFile(() => ({
    workspaceDir: () => workspace,
    closedProjectsForThread,
    turnSpeakerPrincipals: new Map([["t-bob", "pr_bob"]]),
  }));
  return { resolve, closedProjectsForThread };
}

describe("claudeArtifactWorkspaceFile", () => {
  it("never stages a file of a project's folder from a conversation that shuts it", () => {
    const { resolve, closedProjectsForThread } = resolver([workspace]);
    for (const file of ["projects/p-nimbus/files/brief.html", "Projects/p-nimbus/files/brief.html", "projectſ/p-nimbus/files/brief.html", "brief-link.html", join(workspace, "projects", "p-nimbus", "files", "brief.html")]) {
      expect(resolve("b-alice", file, "t-bob"), file).toBeNull();
    }
    expect(closedProjectsForThread).toHaveBeenCalledWith("b-alice", "t-bob", ["pr_bob"]);
    // the rest of the workspace is still published
    expect(resolve("b-alice", "page.html", "t-bob")).toMatch(/page\.html$/);
  });

  it("stages it in the project person's own conversation", () => {
    const { resolve } = resolver([]);
    expect(resolve("b-alice", "projects/p-nimbus/files/brief.html", "t-alice")).toMatch(/brief\.html$/);
  });
});
