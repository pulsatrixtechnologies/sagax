import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOM_PLAN_READ_LIMIT, fileRoomPlanStore } from "../rooms/room-plan-versions.ts";
import { policyFor } from "../tools/tool-policy.ts";
import { getOrPostGroupPlan } from "./groups-http-plan.ts";
import { PASS, type RouteContext } from "./table.ts";

function call(input: {
  method: string;
  body?: unknown;
  readOnly: boolean;
  visible?: boolean;
  dataDir: string;
  authKind?: string;
  offset?: number;
}) {
  let status = 0;
  let payload: unknown;
  const group = { id: "lumen", humanIds: ["person-pebble"] };
  const ctx = {
    path: "/api/groups/lumen/plan",
    url: new URL(`http://localhost/api/groups/lumen/plan${input.offset ? `?offset=${input.offset}` : ""}`),
    method: input.method,
    auth: input.authKind === "loopback"
      ? { kind: "loopback" }
      : { kind: "session", session: { principalId: "person-pebble" } },
    json(_res: unknown, code: number, data: unknown) {
      status = code;
      payload = data;
    },
    readBody: async () => input.body,
    res: {},
    req: {},
  } as unknown as RouteContext;
  return getOrPostGroupPlan({
    store: { group: (id: string) => (id === "lumen" ? group : undefined) },
    isPerspicax: true,
    groupPostAllowed: () => !input.readOnly,
    dataDir: input.dataDir,
  }, ctx, {
    visible: { everything: false, group: () => input.visible !== false, bot: () => false },
    viewerId: "person-pebble",
  }).then((result) => ({ status, payload, result }));
}

describe("room plan route", () => {
  it("separates reading a plan from saving a revision and keeps group deletion off by default", async () => {
    const path = "/api/groups/lumen/plan";
    expect(policyFor("GET", path)).toMatchObject({
      matched: true, tier: "read", readOnly: true, scope: "groups:read", defaultEnabled: true,
    });
    expect(policyFor("POST", path)).toMatchObject({
      matched: true, tier: "write", readOnly: false, scope: "groups:write", defaultEnabled: true,
    });
    const unsupported = await call({ method: "DELETE", readOnly: false, dataDir: "" });
    expect(unsupported.result).toBe(PASS);
    expect(policyFor("DELETE", "/api/groups/lumen")).toMatchObject({
      matched: true, destructive: true, defaultEnabled: false,
    });
  });

  it("keeps a read-only room read-only and still shows the plan", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "room-plan-route-"));
    const saved = await call({ method: "POST", body: { text: "Keep the shore log short.", baseRevision: 0 }, readOnly: false, dataDir });
    expect(saved.status).toBe(200);
    const refused = await call({ method: "POST", body: { text: "Overwrite it.", baseRevision: 1 }, readOnly: true, dataDir });
    expect(refused.status).toBe(403);
    expect(refused.payload).toMatchObject({ code: "read_only" });
    const listed = fileRoomPlanStore(dataDir).list("lumen");
    expect(listed).toHaveLength(1);
    expect(listed[0]?.text).toBe("Keep the shore log short.");
    const read = await call({ method: "GET", readOnly: true, dataDir });
    expect(read.status).toBe(200);
    expect(read.payload).toMatchObject({ current: { text: "Keep the shore log short." } });
  });

  it("refuses an empty plan and a hidden room", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "room-plan-route-"));
    const empty = await call({ method: "POST", body: { text: "  " }, readOnly: false, dataDir });
    expect(empty.status).toBe(422);
    expect(fileRoomPlanStore(dataDir).list("lumen")).toEqual([]);
    const hidden = await call({ method: "GET", readOnly: false, visible: false, dataDir });
    expect(hidden.status).toBe(404);
  });

  it("pages the read and still saves the revision after the first page", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "room-plan-route-"));
    for (let revision = 1; revision <= ROOM_PLAN_READ_LIMIT + 1; revision += 1) {
      const saved = await call({ method: "POST", body: { text: `Plan ${revision}.`, baseRevision: revision - 1 }, readOnly: false, dataDir });
      expect(saved.status, `save ${revision}`).toBe(200);
    }
    const read = await call({ method: "GET", readOnly: true, dataDir });
    expect(read.status).toBe(200);
    expect(read.payload).toMatchObject({
      current: { revision: ROOM_PLAN_READ_LIMIT + 1 },
      total: ROOM_PLAN_READ_LIMIT + 1,
      nextOffset: ROOM_PLAN_READ_LIMIT,
    });
    const body = read.payload as { versions: Array<{ revision: number }> };
    expect(body.versions).toHaveLength(ROOM_PLAN_READ_LIMIT);
    expect(body.versions.at(-1)?.revision).toBe(ROOM_PLAN_READ_LIMIT + 1);
    const older = await call({ method: "GET", readOnly: true, dataDir, offset: ROOM_PLAN_READ_LIMIT });
    expect(older.payload).toMatchObject({ versions: [{ revision: 1, text: "Plan 1." }], current: { revision: ROOM_PLAN_READ_LIMIT + 1 } });
    expect(fileRoomPlanStore(dataDir).list("lumen")).toHaveLength(ROOM_PLAN_READ_LIMIT + 1);
  });
});

it("reports the same posting right on read and refuses both methods outside the room", async () => {
  for (const readOnly of [true, false]) {
    const read = await call({ method: "GET", readOnly, dataDir: "" });
    expect(read.payload).toMatchObject({ canEdit: !readOnly });
  }
  for (const method of ["GET", "POST"]) {
    expect(await call({ method, readOnly: false, visible: false, dataDir: "" }))
      .toMatchObject({ status: 404, payload: { error: "no such group" } });
  }
});
