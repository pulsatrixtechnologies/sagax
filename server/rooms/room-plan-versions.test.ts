import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ROOM_PLAN_PAGE_MAX,
  ROOM_PLAN_READ_LIMIT,
  currentRoomPlan,
  fileRoomPlanStore,
  roomPlanExcerpt,
  saveRoomPlan,
} from "./room-plan-versions.ts";

function dir(): string {
  return mkdtempSync(join(tmpdir(), "room-plan-"));
}

describe("room plan versions", () => {
  it("keeps every version and leaves an empty plan out of the prompt", () => {
    const root = dir();
    const store = fileRoomPlanStore(root);
    const first = saveRoomPlan(store, "lumen", { text: "Keep the shore log short.", baseRevision: 0, now: "2026-12-12T12:00:00.000Z" });
    const second = saveRoomPlan(store, "lumen", { text: "Add the field note.", baseRevision: 1, now: "2026-12-12T13:00:00.000Z" });
    expect(first.ok && second.ok).toBe(true);
    expect(readdirSync(join(root, "room-plans", "lumen")).sort()).toEqual(["1.json", "2.json"]);
    expect(currentRoomPlan(root, "lumen")?.text).toBe("Add the field note.");
    expect(roomPlanExcerpt(null)).toBe("");
    expect(roomPlanExcerpt(currentRoomPlan(root, "lumen"))).toMatch(/version 2/);
    expect(roomPlanExcerpt(currentRoomPlan(root, "lumen"))).toMatch(/field note/);
    if (process.platform !== "win32") {
      expect(statSync(join(root, "room-plans", "lumen", "1.json")).mode & 0o777).toBe(0o600);
    }
  });

  it("refuses an empty plan, a stale revision, and a plan that is too long, and writes nothing", () => {
    const root = dir();
    const store = fileRoomPlanStore(root);
    expect(saveRoomPlan(store, "lumen", { text: "   ", baseRevision: 0 }).ok).toBe(false);
    const tooLong = saveRoomPlan(store, "lumen", { text: "x".repeat(ROOM_PLAN_PAGE_MAX + 1), baseRevision: 0 });
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.code).toBe("too_long");
    const saved = saveRoomPlan(store, "lumen", { text: "Keep the shore log short.", baseRevision: 0 });
    expect(saved.ok).toBe(true);
    const conflict = saveRoomPlan(store, "lumen", { text: "A different plan.", baseRevision: 0 });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.code).toBe("conflict");
    expect(store.list("lumen")).toHaveLength(1);
    expect(store.list("lumen")[0]?.text).toBe("Keep the shore log short.");
    expect(readdirSync(join(root, "room-plans", "lumen"))).toEqual(["1.json"]);
  });

  it("keeps save 25 on disk and returns one page of the read", () => {
    const root = dir();
    const store = fileRoomPlanStore(root);
    for (let revision = 1; revision <= ROOM_PLAN_READ_LIMIT + 1; revision += 1) {
      const saved = saveRoomPlan(store, "lumen", { text: `Plan ${revision}.`, baseRevision: revision - 1, now: "2026-12-12T12:00:00.000Z" });
      expect(saved.ok, `save ${revision}`).toBe(true);
    }
    const names = readdirSync(join(root, "room-plans", "lumen")).sort((a, b) => Number(a.replace(".json", "")) - Number(b.replace(".json", "")));
    expect(names).toHaveLength(ROOM_PLAN_READ_LIMIT + 1);
    expect(names[0]).toBe("1.json");
    expect(names.at(-1)).toBe(`${ROOM_PLAN_READ_LIMIT + 1}.json`);
    expect(currentRoomPlan(root, "lumen")?.revision).toBe(ROOM_PLAN_READ_LIMIT + 1);
    const first = store.page("lumen");
    expect(first.total).toBe(ROOM_PLAN_READ_LIMIT + 1);
    expect(first.versions).toHaveLength(ROOM_PLAN_READ_LIMIT);
    expect(first.versions[0]?.revision).toBe(2);
    expect(first.versions.at(-1)?.revision).toBe(ROOM_PLAN_READ_LIMIT + 1);
    expect(first.nextOffset).toBe(ROOM_PLAN_READ_LIMIT);
    const older = store.page("lumen", { offset: first.nextOffset });
    expect(older.versions.map((version) => version.revision)).toEqual([1]);
    expect(older.nextOffset).toBeUndefined();
    expect(older.versions[0]?.text).toBe("Plan 1.");
  });
});
