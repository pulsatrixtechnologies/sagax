import { describe, expect, it } from "vitest";

import { admitBotOrder } from "./bot-order-turn.ts";

const laptop = { key: "laptop", online: true, access: "always" as const, localVm: true };
const tower = { key: "tower", online: true, access: "always" as const, localVm: false };

describe("a turn admitted on a bot's own order", () => {
  it("keeps a cloud selection on Auto and pins the computer it starts on", () => {
    const admitted = admitBotOrder({
      bot: { computer: "cloud" },
      works: { auto: true },
      personOrder: ["computer:laptop", "cloud"],
      devices: [laptop, tower],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(admitted?.works).toEqual({ auto: true });
    expect(admitted?.order).toEqual({ first: "cloud", only: true });
    expect(admitted?.pinKey).toBeNull();
  });

  it("fixes a selection that has no cloud, and does not pin an Ask computer", () => {
    const vm = admitBotOrder({
      bot: { computerOrder: ["vm", "computers"] },
      works: { auto: false, fixed: "local" },
      personOrder: null,
      devices: [{ ...laptop, online: false }, { ...tower, localVm: true }],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(vm?.works).toEqual({ auto: false, fixed: "vm" });
    expect(vm?.pinKey).toBe("tower");
    expect(vm?.fromOrder).toBe(true);
    const ask = admitBotOrder({
      bot: { computerOrder: ["computers"] },
      works: { auto: false, fixed: "local" },
      personOrder: null,
      devices: [{ ...laptop, access: "ask", localVm: false }],
      kind: "routine",
      sandboxConfigured: true,
    });
    expect(ask?.pinKey).toBeNull();
    expect(ask?.fromOrder).toBe(false);
  });

  it("leaves a bot that follows the person's order on that path", () => {
    expect(admitBotOrder({
      bot: { computer: undefined },
      works: { auto: true },
      personOrder: ["computer:laptop", "cloud"],
      devices: [laptop],
      kind: "asked",
      sandboxConfigured: true,
    })).toBeNull();
    expect(admitBotOrder({
      bot: { computer: "off" },
      works: { auto: false, fixed: "off" },
      personOrder: null,
      devices: [laptop],
      kind: "asked",
      sandboxConfigured: true,
    })).toBeNull();
  });
});
