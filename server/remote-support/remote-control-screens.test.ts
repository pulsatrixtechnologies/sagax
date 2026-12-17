import { describe, expect, it } from "vitest";

import { SCREEN_CHANGES_PER_SECOND, createScreensChannel } from "./remote-control-screens.ts";

/** A selectable screen id: the Windows names and stable ids the assistant
 * lists look like this. */
const ID = "\\\\.\\DISPLAY2";

function harness() {
  const selected: string[] = [];
  let clock = 1_000_000;
  const channel = createScreensChannel(
    (id) => { selected.push(id); return true; },
    () => clock,
  );
  return { channel, selected, advance: (ms: number) => { clock += ms; } };
}

describe("createScreensChannel", () => {
  it("answers the screens cap and consumes only screen selections", () => {
    const { channel, selected } = harness();
    expect(channel.cap).toBe("screens");
    expect(channel.onMessage?.({ t: "ev", e: [] })).toBe(false);
    expect(selected).toEqual([]);
  });

  it("forwards a well-formed id and accepts the all-screens value", () => {
    const { channel, selected } = harness();
    expect(channel.onMessage?.({ t: "screen", id: ID })).toBe(true);
    expect(channel.onMessage?.({ t: "screen", id: "all" })).toBe(true);
    expect(selected).toEqual([ID, "all"]);
  });

  it("refuses a malformed id and sends nothing", () => {
    const { channel, selected } = harness();
    const bad = [
      { t: "screen" },
      { t: "screen", id: null },
      { t: "screen", id: 7 },
      { t: "screen", id: "" },
      { t: "screen", id: "a".repeat(129) },
      { t: "screen", id: "two words" },
      { t: "screen", id: "tab\there" },
      { t: "screen", id: "tailcat\u0000name" },
    ];
    for (const message of bad) expect(channel.onMessage?.(message)).toBe(true);
    expect(selected).toEqual([]);
  });

  it("refuses more than five changes in one second and accepts after the window rolls", () => {
    const { channel, selected, advance } = harness();
    for (let i = 0; i < SCREEN_CHANGES_PER_SECOND + 3; i++) {
      channel.onMessage?.({ t: "screen", id: `s${i}` });
    }
    expect(selected).toHaveLength(SCREEN_CHANGES_PER_SECOND);
    advance(1000);
    expect(channel.onMessage?.({ t: "screen", id: "next" })).toBe(true);
    expect(selected.at(-1)).toBe("next");
  });

  it("counts nothing while the session refuses the selection", () => {
    const selected: string[] = [];
    let clock = 1_000_000;
    let accept = false;
    const channel = createScreensChannel(
      (id) => { if (accept) selected.push(id); return accept; },
      () => clock,
    );
    for (let i = 0; i < SCREEN_CHANGES_PER_SECOND + 3; i++) {
      channel.onMessage?.({ t: "screen", id: `s${i}` });
    }
    accept = true; // the selection can go through again without spending the window
    expect(channel.onMessage?.({ t: "screen", id: "next" })).toBe(true);
    expect(selected).toEqual(["next"]);
    clock += 1000;
  });
});