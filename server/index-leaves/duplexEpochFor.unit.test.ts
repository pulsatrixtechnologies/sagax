// Part of #6173. duplexEpochFor memoizes one duplex epoch per thread: the
// first call for a thread asks host.duplexEpoch and stores the value in
// host.duplexEpochByThread; every later call for the same thread returns the
// stored value without calling host.duplexEpoch again. startDuplexCallTurn
// relies on it (server/index-leaves/startDuplexCallTurn.ts).
import { describe, expect, it, vi } from "vitest";

import { createDuplexEpochFor } from "./duplexEpochFor.ts";

describe("createDuplexEpochFor", () => {
  it("first call for a thread calls host.duplexEpoch once and stores the result in the map", () => {
    const duplexEpoch = vi.fn(() => "e1");
    const map = new Map<string, string>();
    const host = { duplexEpoch, duplexEpochByThread: map };
    const getHost = vi.fn(() => host);
    const duplexEpochFor = createDuplexEpochFor(getHost);

    expect(duplexEpochFor("t1")).toBe("e1");
    expect(getHost).toHaveBeenCalled();
    expect(duplexEpoch).toHaveBeenCalledTimes(1);
    expect(duplexEpoch).toHaveBeenCalledWith();
    expect(map.get("t1")).toBe("e1");
  });

  it("second call for the same thread returns the stored epoch and does not call host.duplexEpoch", () => {
    const duplexEpoch = vi.fn(() => "e1");
    const map = new Map<string, string>();
    const host = { duplexEpoch, duplexEpochByThread: map };
    const duplexEpochFor = createDuplexEpochFor(() => host);

    expect(duplexEpochFor("t1")).toBe("e1");
    expect(duplexEpochFor("t1")).toBe("e1");
    expect(duplexEpoch).toHaveBeenCalledTimes(1);
  });

  it("another thread gets its own epoch from a separate call", () => {
    let n = 0;
    const duplexEpoch = vi.fn(() => `e${++n}`);
    const map = new Map<string, string>();
    const host = { duplexEpoch, duplexEpochByThread: map };
    const duplexEpochFor = createDuplexEpochFor(() => host);

    expect(duplexEpochFor("t1")).toBe("e1");
    expect(duplexEpochFor("t2")).toBe("e2");
    expect(duplexEpoch).toHaveBeenCalledTimes(2);
    expect(map.get("t1")).toBe("e1");
    expect(map.get("t2")).toBe("e2");
  });

  it("a value already in the map is returned as is, without calling host.duplexEpoch", () => {
    const duplexEpoch = vi.fn(() => "new");
    const map = new Map<string, string>([["t1", "pre-existing"]]);
    const host = { duplexEpoch, duplexEpochByThread: map };
    const duplexEpochFor = createDuplexEpochFor(() => host);

    expect(duplexEpochFor("t1")).toBe("pre-existing");
    expect(duplexEpoch).not.toHaveBeenCalled();
    expect(map.get("t1")).toBe("pre-existing");
  });
});