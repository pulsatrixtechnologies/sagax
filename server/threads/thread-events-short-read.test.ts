import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { readThreadEvents } from "./thread-events.ts";

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, readSync(fd: number, buffer: Buffer, offset: number, length: number, position: number) {
    return fs.readSync(fd, buffer, offset, Math.min(length, 997), position);
  } };
});

it("keeps the newest events across short reads and a later append", () => {
  const eventsDir = mkdtempSync(join(tmpdir(), "river-events-"));
  try {
    const file = join(eventsDir, "river.ndjson");
    const event = (eventId: string) => JSON.stringify({ eventId, threadId: "river", provider: "test",
      type: "turn.started", createdAt: new Date().toISOString() });
    const read = () => readThreadEvents({ eventsDir, nativeDir: join(eventsDir, "native"), threadId: "river", limit: 2 }).entries;
    writeFileSync(file, "é".repeat(41000) + "\n" + event("reed") + "\n" + event("stone"));
    expect(read()).toHaveLength(2);
    appendFileSync(file, "\n" + event("bank") + "\n");
    expect(read()).toContainEqual(expect.objectContaining({ data: expect.objectContaining({ eventId: "bank" }) }));
  } finally {
    rmSync(eventsDir, { recursive: true, force: true });
  }
});
