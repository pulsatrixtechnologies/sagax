import { describe, expect, it, vi } from "vitest";

import type { ConfinedWriteCarrier, ConfinedWriteRequest } from "../approvals/confined-writes.ts";
import { createMemoryWrites, type MemoryWriteKind, type MemoryWriterDeps } from "./internal-memory-writes.ts";

vi.mock("../person-memory/turn-records.ts", () => ({ recordsForTurnBot: () => ({}), turnIsRecordsOwners: () => true }));
vi.mock("./internal-memory-records.ts", async (real) => ({ ...await real<object>(), handleMemoryRecord: vi.fn(() => ({ status: 200, body: { ok: true } })) }));
const { handleMemoryRecord } = await import("./internal-memory-records.ts");

function setup(confined: boolean) {
  const carriers = new Map<string, ConfinedWriteCarrier>();
  const asked: ConfinedWriteRequest[] = [];
  const ok = () => vi.fn(() => ({ ok: true as const }));
  const deps = {
    updateMemory: ok(), updateGroupMemory: ok(), appendMemoryLog: ok(), updateRules: ok(), updateDoc: ok(), appendDecision: vi.fn(),
    saveTeamMemory: vi.fn(() => ({ entry: { id: "e", kind: "term", name: "Door", detail: "Blue", aliases: [] } })),
    confinedWrites: { waits: () => confined, carries: (kind: string, carrier: ConfinedWriteCarrier) => { carriers.set(kind, carrier); }, ask: (_from: unknown, request: ConfinedWriteRequest) => { asked.push(request); return { status: 202, body: { waiting: true } }; } },
  };
  return { write: createMemoryWrites(deps as unknown as MemoryWriterDeps), deps, carriers, asked };
}
const from = { botId: "b", threadId: "t" };
const update = { action: "append", text: "The blue door" };
const CASES: Array<[MemoryWriteKind, Record<string, unknown>, (deps: any) => unknown, Record<string, unknown>]> = [
  ["memory", { botId: "b", update, source: "chat" }, (deps) => deps.updateMemory, { botId: "b", update: { action: "append" }, source: "chat" }],
  ["group-memory", { groupId: "g", update, source: "room" }, (deps) => deps.updateGroupMemory, { groupId: "g", update: { action: "forget" }, source: "room" }],
  ["memory-log", { botId: "b", text: "The blue door", source: "chat" }, (deps) => deps.appendMemoryLog, { botId: "b", text: " ", source: "chat" }],
  ["rules", { botId: "b", threadId: "t", update }, (deps) => deps.updateRules, { botId: "b", threadId: "t", update: { action: "append", text: "" } }],
  ["docs", { botId: "b", threadId: "t", update: { action: "write", path: "docs/a.md", text: "The blue door" } }, (deps) => deps.updateDoc, { botId: "b", threadId: "t", update: { action: "write", path: "../a.md", text: "x" } }],
  ["team-memory", { section: "S", botId: "b", botName: "Nimbus", threadId: "t", entry: { kind: "term", name: "Door", detail: "The blue door" } }, (deps) => deps.saveTeamMemory, { entry: { kind: "nope", name: "Door", detail: "x" } }],
  ["memory-record", { confidential: false, memoryEnabled: true, threadId: "t", botId: "b", body: { id: "r", text: "The blue door" } }, () => handleMemoryRecord, { confidential: false, memoryEnabled: false, threadId: "t", botId: "b", body: { id: "r", text: "x" } }],
];

describe("what the memory tools write", () => {
  it.each(CASES)("%s: at once in an ordinary turn, on the person's yes in a confined one", (kind, payload, writer, bad) => {
    vi.mocked(handleMemoryRecord).mockClear();
    const own = setup(false);
    expect(own.write(from, kind, payload).status).toBeLessThan(202);
    expect(writer(own.deps)).toHaveBeenCalledTimes(1);
    expect(own.asked).toEqual([]);

    vi.mocked(handleMemoryRecord).mockClear();
    const mail = setup(true);
    expect(mail.write(from, kind, payload).status).toBe(202);
    expect(writer(mail.deps)).not.toHaveBeenCalled();
    expect(mail.asked).toHaveLength(1);
    expect(mail.asked[0]!.text).toContain("The blue door");
    expect(JSON.stringify(mail.asked[0]!.input)).toContain("The blue door");
    expect(mail.write(from, kind, bad).status, "what no yes could save").toBeGreaterThanOrEqual(400);
    expect(mail.asked).toHaveLength(1);
    expect(mail.carriers.get(kind)!.yes(mail.asked[0]!.payload)).toEqual({ ok: true });
    expect(writer(mail.deps)).toHaveBeenCalledTimes(1);
  });

  it.each(CASES)("%s: at once in a confined turn too when an Always allow of the person's answers [M-20261224-016]", (kind, payload, writer) => {
    vi.mocked(handleMemoryRecord).mockClear();
    const s = setup(true);
    s.deps.confinedWrites.ask = (() => null) as never;
    expect(createMemoryWrites(s.deps as unknown as MemoryWriterDeps)(from, kind, payload).status).toBeLessThan(202);
    expect(writer(s.deps)).toHaveBeenCalledTimes(1);
  });

  it("names what the card does not show of where it goes, for the Always allow it keeps", () => {
    const s = setup(true);
    s.write(from, "group-memory", { groupId: "g", update, source: "room" });
    s.write(from, "memory", { botId: "b", update, source: "chat" });
    expect(s.asked[0]!.exact).toEqual({ groupId: "g", input: update });
    expect(s.asked[1]!.exact, "its card says it all").toBeUndefined();
  });

  it("says on the card what goes and what comes", () => {
    const s = setup(true);
    s.write(from, "rules", { botId: "b", threadId: "t", update: { action: "remove", oldText: "Old" } });
    s.write(from, "memory", { botId: "b", source: "chat", update: { action: "replace", oldText: "Old", text: "New" } });
    s.write(from, "docs", { botId: "b", threadId: "t", update: { action: "delete", path: "docs/a.md" } });
    s.write(from, "docs", { botId: "b", threadId: "t", update: { action: "write", path: "docs/a.md", text: "New" } });
    expect(s.asked.map(({ text }) => text)).toEqual(["- Old", "- Old · + New", "- docs/a.md", "docs/a.md · New"]);
  });

  it("tells an approved document from the others, and says why one could not be written", () => {
    const s = setup(true);
    s.write(from, "docs", { botId: "b", threadId: "t", update: { action: "write", path: "HEARTBEAT.md", text: "x" } });
    s.carriers.get("docs")!.yes(s.asked[0]!.payload);
    expect(s.deps.updateDoc).toHaveBeenCalledWith("b", expect.anything(), { threadId: "t", via: "confined" });
    s.deps.updateDoc.mockReturnValueOnce({ ok: false, code: "over-budget", error: "Too long." } as never);
    expect(s.carriers.get("docs")!.yes(s.asked[0]!.payload)).toEqual({ ok: false, status: 413, error: "Too long." });
  });
});
