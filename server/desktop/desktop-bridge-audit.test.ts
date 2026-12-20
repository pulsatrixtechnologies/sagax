// The append-only audit of the desktop bridge (desktop-bridge-routes.ts) and
// the computer tag each row carries so the journal reads per computer (#8611).
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createBridgeAudit, withCurrentComputer } from "./desktop-bridge-routes.ts";

const dirs: string[] = [];
const auditFile = () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-audit-"));
  dirs.push(dir);
  return join(dir, "desktop-bridge-audit.jsonl");
};
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("the audit row's computer (#8611)", () => {
  it("tags a desktop row with the connected computer and leaves the rest alone", () => {
    const row = { person: "ada", botId: "b1", threadId: "t1", target: "user-desktop", kind: "tool" as const, detail: "run_cmd ls", ok: true };
    expect(withCurrentComputer(row, "d1")).toMatchObject({ computer: "d1" });
    expect(withCurrentComputer({ ...row, computer: "d2" }, "d1")).toMatchObject({ computer: "d2" });
    expect(withCurrentComputer({ ...row, target: "user-sandbox" }, "d1")).not.toHaveProperty("computer");
    expect(withCurrentComputer(row, undefined)).not.toHaveProperty("computer");
  });

  it("writes the computer on the row and reads it back per person", () => {
    const file = auditFile();
    const audit = createBridgeAudit(file);
    audit.record(withCurrentComputer({ person: "ada", botId: "b1", threadId: "t1", target: "user-desktop", kind: "tool", detail: "run_cmd ls", ok: true }, "d1"));
    audit.record({ person: "bob", botId: "b2", target: "user-desktop", kind: "tool", detail: "other", ok: true });
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(JSON.parse(lines[0]!)).toMatchObject({ person: "ada", computer: "d1", detail: "run_cmd ls" });
    expect(audit.recent("ada")).toHaveLength(1);
    expect(audit.recent("ada")[0]).toMatchObject({ computer: "d1", threadId: "t1" });
  });
});