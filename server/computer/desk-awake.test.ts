import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_LOCAL_VM_IDLE_TIMEOUT_MINUTES } from "../config.ts";
import { perBotLocalVmTarget, poolLocalVmTarget, SHARED_LOCAL_VM_TARGET } from "./container-computer.ts";
import { LocalVmIdleTimer } from "./local-vm-idle.ts";
import { botDeskStaysAwake, keepDesktopRunningPatch, stopIdleDesk, targetDeskStaysAwake } from "./desk-awake.ts";

describe("a bot can keep its own desk awake", () => {
  afterEach(() => vi.useRealTimers());

  it("opts in per bot, and the default stays the 10 minute stop", async () => {
    expect(DEFAULT_LOCAL_VM_IDLE_TIMEOUT_MINUTES).toBe(10);
    const bots: Record<string, { keepDesktopRunning?: unknown }> = {
      ada: { keepDesktopRunning: true },
      nimbus: {},
    };
    const ada = perBotLocalVmTarget("ada");
    const nimbus = perBotLocalVmTarget("nimbus");
    expect(ada.botId).toBe("ada");
    expect(targetDeskStaysAwake(ada, (id) => bots[id])).toBe(true);
    expect(targetDeskStaysAwake(nimbus, (id) => bots[id])).toBe(false);
    expect(targetDeskStaysAwake(SHARED_LOCAL_VM_TARGET, (id) => bots[id])).toBe(false);
    expect(targetDeskStaysAwake(poolLocalVmTarget(1), (id) => bots[id])).toBe(false);
    expect(targetDeskStaysAwake(perBotLocalVmTarget("missing"), () => undefined)).toBe(false);
    expect(botDeskStaysAwake({ keepDesktopRunning: "true" })).toBe(false);
    expect(botDeskStaysAwake({ keepDesktopRunning: true })).toBe(true);
    expect(keepDesktopRunningPatch("yes")).toEqual({ ok: false, error: "keepDesktopRunning must be true or false" });
    expect(keepDesktopRunningPatch(true)).toEqual({ ok: true, value: true });

    const stops: string[] = [];
    let adaOn = true;
    const lookup = (id: string) => (id === "ada" ? { keepDesktopRunning: adaOn } : bots[id]);
    const run = (target: { key: string; botId?: string }) => stopIdleDesk({
      staysAwake: () => targetDeskStaysAwake(target, lookup),
      status: async () => ({ container: "running", managed: true }),
      stop: async () => { stops.push(target.key); },
    });
    expect(await run(ada)).toBe("kept");
    expect(await run(nimbus)).toBe("stopped");
    expect(await run(SHARED_LOCAL_VM_TARGET)).toBe("stopped");
    expect(stops).toEqual([nimbus.key, SHARED_LOCAL_VM_TARGET.key]);
    adaOn = false;
    expect(await run(ada)).toBe("stopped");
    expect(stops).toEqual([nimbus.key, SHARED_LOCAL_VM_TARGET.key, ada.key]);
  });

  it("reads the choice again after the status call, so a flip during the wait wins", async () => {
    let on = false;
    let stopped = false;
    const outcome = await stopIdleDesk({
      staysAwake: () => on,
      status: async () => {
        on = true;
        return { container: "running", managed: true };
      },
      stop: async () => { stopped = true; },
    });
    expect(outcome).toBe("kept");
    expect(stopped).toBe(false);
  });

  it("does not stop while the bot keeps the desk awake, then resumes the 10 minute stop", async () => {
    vi.useFakeTimers();
    let awake = false;
    const suspend = vi.fn(async () => {});
    const idle = new LocalVmIdleTimer(10 * 60_000, () => awake, suspend);
    idle.touch();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(suspend).toHaveBeenCalledOnce();
    suspend.mockClear();
    awake = true;
    idle.touch();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(suspend).not.toHaveBeenCalled();
    awake = false;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(suspend).toHaveBeenCalledOnce();
  });
});
