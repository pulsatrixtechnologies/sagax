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
    expect(admitted?.places).toEqual(["cloud", "this_computer"]);
  });

  it("keeps a selection on Auto and pins an Ask, Never or unknown computer", () => {
    const vm = admitBotOrder({
      bot: { computerOrder: ["vm", "computers"] },
      works: { auto: false, fixed: "local" },
      personOrder: null,
      devices: [{ ...laptop, online: false }, { ...tower, localVm: true }],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(vm?.works).toEqual({ auto: true });
    expect(vm?.order).toEqual({ first: "local_vm", only: true });
    expect(vm?.pinKey).toBe("tower");
    expect(vm?.fromOrder).toBe(false);
    expect(vm?.places).toEqual(["local_vm", "this_computer"]);
    // A routine skips Ask, and Never or an unregistered key is not usable.
    // The turn still pins that computer: otherwise the work runs on another
    // machine the selection does not name (D-20261206-089, the old assertion
    // required a null pin and that is the hole).
    const ask = admitBotOrder({
      bot: { computerOrder: ["computers"] },
      works: { auto: false, fixed: "local" },
      personOrder: null,
      devices: [{ ...laptop, access: "ask", localVm: false }],
      kind: "routine",
      sandboxConfigured: true,
    });
    expect(ask?.pinKey).toBe("laptop");
    expect(ask?.fromOrder).toBe(false);
    // One place stays fixed, so the cloud is not mounted beside it.
    expect(ask?.works).toEqual({ auto: false, fixed: "local" });
    expect(ask?.order).toBeNull();
    const never = admitBotOrder({
      bot: { computerOrder: ["computer:laptop"] },
      works: { auto: false, fixed: "local" },
      personOrder: null,
      devices: [{ ...laptop, access: "never" }],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(never?.pinKey).toBe("laptop");
    expect(never?.fromOrder).toBe(false);
    expect(never?.works).toEqual({ auto: false, fixed: "local" });
    const unknown = admitBotOrder({
      bot: { computerOrder: ["computer:ghost"] },
      works: { auto: false, fixed: "local" },
      personOrder: null,
      devices: [laptop, tower],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(unknown?.pinKey).toBe("ghost");
    expect(unknown?.fromOrder).toBe(false);
    expect(unknown?.works).toEqual({ auto: false, fixed: "local" });
    const onlyVm = admitBotOrder({
      bot: { computer: "vm" },
      works: { auto: false, fixed: "vm" },
      personOrder: null,
      devices: [laptop],
      kind: "asked",
      sandboxConfigured: true,
    });
    expect(onlyVm?.works).toEqual({ auto: false, fixed: "vm" });
    expect(onlyVm?.pinKey).toBe("laptop");
    expect(onlyVm?.places).toEqual(["local_vm"]);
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
