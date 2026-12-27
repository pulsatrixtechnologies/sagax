import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startOrgServer } from "../testing/org-server-harness.ts";

it("returns a stranded folder at startup and lets the owner recover both spellings", async () => {
  const user = { sub: "01J9WPADA00000000000000000", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" as const };
  const server = await startOrgServer({ user, personal: true, startMs: 90000 });
  try {
    const { body } = await server.api("POST", "/api/bots", undefined, { name: "Nimbus" });
    const id = body.bot.id;
    const dir = join(server.home, ".sagax");
    mkdirSync(join(dir, "workspaces", id, "skills", "Drafts"), { recursive: true });
    const backup = join(dir, "skill-state", id, "orphan-recovery", "Notes-" + randomUUID());
    mkdirSync(backup, { recursive: true });
    writeFileSync(join(backup, "SKILL.md"), "---\nname: notes\ndescription: Meeting notes\n---\nWrite the notes.\n");
    await server.restart("SIGTERM");
    const api = async (path = "", action?: string) => {
      const response = await server.api(action ? "POST" : "GET", "/api/bots/" + id + "/skills" + path,
        undefined, action ? { action } : undefined);
      expect(response.status).toBe(action === "reimport" ? 201 : 200);
      return response.body;
    };
    expect(await api()).toMatchObject({ orphans: [{ name: "Drafts" }, { name: "Notes" }] });
    expect(await api("/orphans/Drafts/recover", "archive")).toMatchObject({ archived: true });
    expect(await api("/orphans/Notes/recover", "reimport")).toMatchObject({ skill: { name: "notes", enabled: false } });
    expect(await api()).not.toHaveProperty("orphans");
  } finally {
    await server.close();
  }
});
