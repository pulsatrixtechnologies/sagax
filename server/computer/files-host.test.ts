import { describe, expect, it } from "vitest";

import type { DesktopBridges } from "../desktop/desktop-bridge.ts";
import { createComputerFilesHost } from "./files-host.ts";

function makeHost(overrides: Partial<Parameters<typeof createComputerFilesHost>[0]> = {}) {
  const calls: unknown[][] = [];
  const desktopBridges = {
    current: (person: string | null) => ({ id: `desk-${person ?? "none"}` }),
    request: (...args: unknown[]) => { calls.push(args); return Promise.resolve("asked"); },
  } as unknown as DesktopBridges;
  const deps = {
    organization: false,
    home: () => "/home/ada",
    computerPerson: () => "pr_ada",
    threadPerson: (threadId: string) => (threadId === "t-room" ? null : "pr_ada"),
    desktopBridges,
    ...overrides,
  };
  return { host: createComputerFilesHost(deps), calls };
}

describe("createComputerFilesHost", () => {
  it("passes the server's own state through", () => {
    const { host } = makeHost();
    expect(host.organization).toBe(false);
    expect(host.home()).toBe("/home/ada");
    expect(host.computerPerson()).toBe("pr_ada");
    expect(host.threadPerson("t-ada")).toBe("pr_ada");
    expect(host.threadPerson("t-room")).toBeNull();
  });

  it("keeps the organization flag from the deps", () => {
    const { host } = makeHost({ organization: true });
    expect(host.organization).toBe(true);
  });

  it("reads the person's connected computer", () => {
    const { host } = makeHost();
    expect(host.desktop("pr_ada")).toEqual({ id: "desk-pr_ada" });
  });

  it("asks an operation on that computer, always active, for the person", async () => {
    const { host, calls } = makeHost();
    await expect(host.request("pr_ada", { action: "read_file" } as never, "d1")).resolves.toBe("asked");
    expect(calls).toEqual([["pr_ada", expect.objectContaining({ action: "read_file" }), expect.any(Function), undefined, "d1"]]);
    const active = calls[0]?.[2] as () => boolean;
    expect(active()).toBe(true);
  });
});