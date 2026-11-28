import { describe, expect, it, vi } from "vitest";
import {
  applyResourcesBeforeStart,
  DEFAULT_DESKTOP_RESOURCES,
  MAX_DESKTOP_CPUS,
  MAX_DESKTOP_MEMORY_GB,
  MIN_DESKTOP_CPUS,
  MIN_DESKTOP_MEMORY_GB,
  PIDS_LIMIT,
  raisePidsLimit,
  resourceArgs,
} from "./container-limits.ts";

describe("container desktop resource limits", () => {
  it("defaults to 4 GiB and 2 CPUs with documented bounds", () => {
    expect(DEFAULT_DESKTOP_RESOURCES).toEqual({ memoryGb: 4, cpus: 2 });
    expect(MIN_DESKTOP_MEMORY_GB).toBe(2);
    expect(MAX_DESKTOP_MEMORY_GB).toBe(128);
    expect(MIN_DESKTOP_CPUS).toBe(1);
    expect(MAX_DESKTOP_CPUS).toBe(64);
    expect(PIDS_LIMIT).toBe(4096);
  });

  it("builds docker resource args with optional swap lock", () => {
    expect(resourceArgs({ memoryGb: 8, cpus: 3 }, { swap: false })).toEqual([
      "--memory", "8g", "--cpus", "3",
    ]);
    expect(resourceArgs({ memoryGb: 8, cpus: 3 }, { swap: true })).toEqual([
      "--memory", "8g", "--memory-swap", "8g", "--cpus", "3",
    ]);
  });

  it("raises a legacy 512 pids limit once", async () => {
    const docker = vi.fn(async () => undefined);
    raisePidsLimit("desk", 512, docker);
    raisePidsLimit("desk", 512, docker);
    await Promise.resolve();
    expect(docker).toHaveBeenCalledTimes(1);
    expect(docker).toHaveBeenCalledWith(["update", "--pids-limit", "4096", "desk"], 15_000);
  });

  it("applies configured resources before start", async () => {
    const docker = vi.fn(async () => undefined);
    await applyResourcesBeforeStart("desk", { memoryGb: 6, cpus: 3 }, docker);
    expect(docker).toHaveBeenCalledWith(
      ["update", "--memory", "6g", "--memory-swap", "6g", "--cpus", "3", "desk"],
      15_000,
    );
  });
});
