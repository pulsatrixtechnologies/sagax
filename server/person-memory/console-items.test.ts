import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { RequestAuth } from "../auth/request-auth.ts";
import { consoleItems, consolePerson, consoleWriter, type ConsoleAccess } from "./console-items.ts";
import { recordSources } from "./record-format.ts";
import { RecordMigration } from "./record-migration.ts";
import { PersonRecords } from "./record-store.ts";

it("copies only personal notes once, preserves tags, quotes and collection order, and mirrors local writes", async () => {
  const root = mkdtempSync(join(tmpdir(), "record-console-"));
  try {
    const records = new PersonRecords({ root });
    const migration = new RecordMigration(records);
    const calls: string[] = [];
    const content = "Section one\n\n* Keep   this layout";
    const responses: Record<string, unknown> = {
      tree: { tiers: [
        { scope: "me", kind: "me", topics: [{ entries: [{ id: "n" }, { id: "n" }, { id: "copy", tags: ["source:sagax"] }] }] },
        { scope: "team", kind: "team", topics: [{ entries: [{ id: "other" }] }] },
      ] },
      "entry?scope=me&id=n": { scope: "me", id: "n", title: "Manual", body: content, tags: ["work"] },
      collections: { collections: [{ scope: "me", id: "c" }, { scope: "org", id: "org" }] },
      "collections/c": { id: "c", scope: "me", title: "Reading", items: [{ rank: 1, note_scope: "me", note_id: "n" }] },
    };
    const access: ConsoleAccess = {
      issuer: "https://example.test", linked: () => true,
      client: { async call(person, method, path) {
        if (person !== "pr_ada" || method !== "GET") throw new Error("wrong caller");
        const name = path.replace("/api/v1/memory/read/", "");
        calls.push(name);
        return { ok: true, status: 200, body: responses[name] };
      } },
      mirror: { push: vi.fn(async () => ({ ok: true as const, scope: "me", id: "copy" })), forget: vi.fn(async () => {}) },
    };
    const auth = { kind: "session", session: { principalId: "pr_ada", idp: { sub: "ada", iss: access.issuer } } } as RequestAuth;
    expect(consolePerson(access, auth, { person: "pr_admin" })).toBeNull();
    expect(consolePerson(access, auth, { person: "pr_ada" })).toBe("pr_ada");
    const readers = { console: () => consoleItems(access.client, "pr_ada", "2026-12-13") };
    expect(await migration.run(readers)).toMatchObject({ read: 2, landed: 2, matches: true });
    expect(calls).toEqual(Object.keys(responses));
    await migration.run(readers);
    expect(records.counts().document).toBe(2);
    expect(records.read("documents/reading")!.doc.header.links).toEqual(["documents/manual"]);
    const manual = records.read("documents/manual")!;
    expect(manual.tags).toEqual(["work"]);
    expect(recordSources(manual.doc)[0]!.quote).toBe(content);
    const write = consoleWriter(access);
    write("pr_ada", records, [manual.id]);
    await vi.waitFor(() => expect(access.mirror.push).toHaveBeenCalledWith("pr_ada", "record:documents/manual", expect.objectContaining({ scope: "me", body: manual.text })));
    await migration.undo();
    expect(records.list()).toEqual([]);
    write("pr_ada", records, [manual.id]);
    await vi.waitFor(() => expect(access.mirror.forget).toHaveBeenCalledWith("pr_ada", "record:documents/manual"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
