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
});