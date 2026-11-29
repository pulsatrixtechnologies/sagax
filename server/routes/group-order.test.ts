import { describe, expect, it, vi } from "vitest";
import { reorderInPlace } from "../../shared/bot-order.ts";
import { createGroupOrderRoutes } from "./group-order.ts";
import { PASS } from "./table.ts";

const rooms = (...ids: string[]) => ids.map((id) => ({ id, name: id }));

describe("PUT /api/groups/order", () => {
  it("reorders visible rooms and refuses unknown or duplicate ids", async () => {
    const list = rooms("a", "b", "c");
    const store = {
      groups: list,
      group: (id: string) => list.find((room) => room.id === id),
      reorderGroups: vi.fn((ids: string[]) => {
        if (!reorderInPlace(list, ids)) return null;
        return list;
      }),
    };
    const route = createGroupOrderRoutes({
      store: store as never,
      visibleFor: () => ({ group: (id) => id !== "hidden" }),
    });
    const json = vi.fn((_res: unknown, status: number, body: unknown) => ({ status, body }));
    const call = (body: unknown) => route({
      req: {} as never,
      res: {} as never,
      path: "/api/groups/order",
      method: "PUT",
      auth: {} as never,
      json,
      readBody: async () => body,
    } as never);

    expect(await call({ groupIds: ["c", "a"] })).toEqual({ status: 200, body: { groupIds: ["c", "b", "a"] } });
    expect(store.reorderGroups).toHaveBeenCalledWith(["c", "a"]);
    expect(await call({ groupIds: ["a", "ghost"] })).toEqual({ status: 400, body: { error: "unknown room: ghost" } });
    expect(await call({ groupIds: ["a", "a"] })).toMatchObject({ status: 400 });
    expect(await call({ groupIds: [] })).toMatchObject({ status: 400 });
    expect(await route({ path: "/api/other", method: "PUT" } as never)).toBe(PASS);
  });
});
