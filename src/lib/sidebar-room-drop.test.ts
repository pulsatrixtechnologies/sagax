import { describe, expect, it } from "vitest";
import { planRoomDrop, roomDropPlace, stepRoom } from "./sidebar-room-drop";

describe("sidebar room drop", () => {
  it("plans a drop before or after another room in the same list", () => {
    expect(planRoomDrop(["a", "b", "c"], "c", "a", "before")).toEqual(["c", "a", "b"]);
    expect(planRoomDrop(["a", "b", "c"], "a", "c", "after")).toEqual(["b", "c", "a"]);
    expect(planRoomDrop(["a", "b"], "a", "b", "before")).toBeNull();
    expect(planRoomDrop(["a", "b"], "ghost", "a", "before")).toBeNull();
  });

  it("steps a room one place with the keyboard", () => {
    expect(stepRoom(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(stepRoom(["a", "b", "c"], "a", -1)).toBeNull();
    expect(stepRoom(["a", "b", "c"], "c", 1)).toBeNull();
  });

  it("picks before or after from the pointer position on the row", () => {
    expect(roomDropPlace(10, 40)).toBe("before");
    expect(roomDropPlace(30, 40)).toBe("after");
  });
});
