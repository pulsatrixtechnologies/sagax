import { describe, expect, it } from "vitest";

import { createRemoteControlChannels } from "./remote-control-channels.ts";

describe("createRemoteControlChannels", () => {
  it("starts empty and answers the caps registered so far, once each", () => {
    const channels = createRemoteControlChannels();
    expect(channels.caps()).toEqual([]);
    channels.register("clip", { cap: "clip" });
    channels.register("clip", { cap: "clip" });
    channels.register("audio", { cap: "audio" });
    expect(channels.caps()).toEqual(["clip", "audio"]);
  });

  it("dispatches only to channels the viewer agreed to, first consumer wins", () => {
    const seen: string[] = [];
    const channels = createRemoteControlChannels();
    channels.register("clip", { cap: "clip", onMessage: () => { seen.push("clip"); return false; } });
    channels.register("screens", { cap: "screens", onMessage: (record) => { seen.push(`screens:${String(record.t)}`); return record.t === "screen"; } });
    expect(channels.dispatch({ t: "screen", id: "x" }, ["screens"])).toBe(true);
    expect(channels.dispatch({ t: "clip" }, ["screens"])).toBe(false); // the screens channel declines it
    expect(channels.dispatch({ t: "screen", id: "x" }, [])).toBe(false); // cap not agreed: never called
    expect(seen).toEqual(["screens:screen", "screens:clip"]);
  });
});