import { describe, expect, it } from "vitest";
import { transcriptRowKeys } from "./transcript-row-keys";

describe("transcriptRowKeys", () => {
  it("keys a send the same before and after the server's copy takes its place", () => {
    const before = transcriptRowKeys([{ id: "m1" }, { id: "optimistic-s1", sendId: "s1" }]);
    const after = transcriptRowKeys([{ id: "m1" }, { id: "m2", sendId: "s1" }]);
    expect(before.get("optimistic-s1")).toBe("send:s1");
    expect(after.get("m2")).toBe("send:s1");
    expect(before.has("m1")).toBe(false);
  });

  it("keys no row by a sendId that two rows carry", () => {
    const keys = transcriptRowKeys([{ id: "m1", sendId: "s1" }, { id: "m2", sendId: "s1" }, { id: "m3", sendId: "s2" }]);
    expect([...keys]).toEqual([["m3", "send:s2"]]);
  });
});
