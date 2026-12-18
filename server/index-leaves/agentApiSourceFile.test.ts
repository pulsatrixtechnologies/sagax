// The files a bot sends with ask_bot or delegate_bot (send_prompt files) are
// read from the source conversation's roots. A project's folder of the bot's
// workspace (M-20261216-012) stays out wherever the conversation's verdict
// shuts it, by any spelling and through a link.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createAgentApiSourceFile } from "./agentApiSourceFile.ts";

const dir = mkdtempSync(join(tmpdir(), "agent-source-file-"));
const workspace = join(dir, "workspace");
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeAll(() => {
  mkdirSync(join(workspace, "projects", "p-nimbus", "files"), { recursive: true });
  writeFileSync(join(workspace, "projects", "p-nimbus", "files", "brief.md"), "Nimbus brief");
  writeFileSync(join(workspace, "notes.md"), "notes");
  symlinkSync(join(workspace, "projects", "p-nimbus", "files", "brief.md"), join(workspace, "brief-link.md"));
});

function source(closed: string[], roots: string[] = [workspace]) {
  const closedProjectsForThread = vi.fn(() => closed);
  const host = {
    agentRefuse: (status: number, code: string, message: string) => ({ status, code, message }),
    messageFileRootsForThread: () => roots,
    closedProjectsForThread,
    turnSpeakerPrincipals: new Map([["t-source", "pr_bob"]]),
  };
  return { read: createAgentApiSourceFile(() => host), closedProjectsForThread };
}

describe("agentApiSourceFile", () => {
  it("never sends a file of a project's folder from a conversation that shuts it", () => {
    const { read, closedProjectsForThread } = source([workspace]);
    for (const path of ["projects/p-nimbus/files/brief.md", "Projects/p-nimbus/files/brief.md", "projectſ/p-nimbus/files/brief.md", "notes/../projects/p-nimbus/files/brief.md", "brief-link.md"]) {
      expect(read({ id: "b-alice" }, "t-source", path), path).toMatchObject({ status: 404, code: "file_not_found" });
    }
    // the verdict is the source conversation's, with the person of its turn
    expect(closedProjectsForThread).toHaveBeenCalledWith("b-alice", "t-source", ["pr_bob"]);
    expect(read({ id: "b-alice" }, "t-source", "notes.md")).toMatchObject({ bytes: 5 });
  });

  it("never sends it through a working folder above the workspace, the workspace named in another case", () => {
    // a disk that ignores case opens WORKSPACE/ as workspace/, and the JS
    // realpath keeps the spelling it was given: the verdict compares the
    // path as the disk spells it, so no case of a folder above projects/
    // reopens it (on a disk that keeps case, the other spelling is not there)
    const { read } = source([workspace], [dir]);
    for (const path of ["workspace/projects/p-nimbus/files/brief.md", "WORKSPACE/projects/p-nimbus/files/brief.md", "WorkSpace/Projects/p-nimbus/files/brief.md"]) {
      expect(read({ id: "b-alice" }, "t-source", path), path).toMatchObject({ status: 404, code: "file_not_found" });
    }
    expect(read({ id: "b-alice" }, "t-source", "workspace/notes.md")).toMatchObject({ bytes: 5 });
  });

  it("sends it from the project person's own conversation", () => {
    const { read } = source([]);
    expect(read({ id: "b-alice" }, "t-source", "projects/p-nimbus/files/brief.md")).toMatchObject({ bytes: 12 });
  });
});
