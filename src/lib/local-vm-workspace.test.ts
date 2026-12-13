import { afterEach, describe, expect, it, vi } from "vitest";
import {
  initialLocalVmWorkspaceSlots,
  nativeViewOverlayIntersects,
  localVmViewerPath,
  openLocalVmViewer,
  readyLocalVmViewerUrl,
  reconcileLocalVmWorkspaceSlots,
  releaseLocalVmWorkspaceControl,
  sanitizeLocalVmWorkspaceStatus,
  selectLocalVmWorkspaceSlot,
  switchLocalVmWorkspaceControl,
  withoutViewerUrl,
} from "./local-vm-workspace";

afterEach(() => vi.unstubAllGlobals());

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

const bots = [
  { id: "vm-a", computer: "vm" as const },
  { id: "vm-b", computer: "vm" as const },
  { id: "vm-c", computer: "vm" as const },
  { id: "cloud", computer: "cloud" as const },
  { id: "hidden", computer: "vm" as const, hidden: true },
];

describe("Local VM native overlay shielding", () => {
  it("hides panes only for visible intersecting overlays", () => {
    const hosts = [rect(100, 100, 400, 300)];
    expect(
      nativeViewOverlayIntersects(hosts, [
        { rect: rect(150, 120, 100, 80), explicit: true, visible: true, zIndex: null },
      ]),
    ).toBe(true);
    expect(
      nativeViewOverlayIntersects(hosts, [
        { rect: rect(10, 10, 40, 40), explicit: true, visible: true, zIndex: null },
        { rect: rect(150, 120, 100, 80), explicit: false, visible: true, zIndex: 9 },
        { rect: rect(150, 120, 100, 80), explicit: true, visible: false, zIndex: 50 },
      ]),
    ).toBe(false);
    expect(
      nativeViewOverlayIntersects(hosts, [
        { rect: rect(450, 350, 100, 100), explicit: false, visible: true, zIndex: 20 },
      ]),
    ).toBe(true);
  });
});

describe("Local VM workspace slots", () => {
  it("starts with the selected VM on the left and another eligible VM on the right", () => {
    expect(initialLocalVmWorkspaceSlots(bots, "vm-b")).toEqual(["vm-b", "vm-a"]);
  });

  it("swaps a duplicate selection instead of showing one bot twice", () => {
    expect(selectLocalVmWorkspaceSlot(["vm-a", "vm-b"], 0, "vm-b")).toEqual([
      "vm-b",
      "vm-a",
    ]);
  });

  it("removes deleted or ineligible bots and fills from remaining VM bots", () => {
    expect(reconcileLocalVmWorkspaceSlots(["vm-a", "vm-b"], bots.slice(1))).toEqual([
      "vm-c",
      "vm-b",
    ]);
  });
});

describe("Local VM workspace control", () => {
  function port({ held = false, owned = false } = {}) {
    const calls: string[] = [];
    return {
      calls,
      value: {
        async take(botId: string) {
          calls.push(`take:${botId}`);
          if (held) return { held: true, helpReason: null, owned, acquired: false };
          held = true;
          owned = true;
          return { held: true, helpReason: null, owned: true, acquired: true };
        },
        async release(botId: string) {
          calls.push(`release:${botId}`);
          if (!owned) return { held, helpReason: null, released: false };
          held = false;
          owned = false;
          return { held: false, helpReason: null, released: true };
        },
        async setInteractive(contextId: string | null) {
          calls.push(`interactive:${contextId ?? "none"}`);
          return true;
        },
      },
    };
  }

  it("releases and demotes the old pane before taking the next pane", async () => {
    const fixture = port();
    const result = await switchLocalVmWorkspaceControl(
      fixture.value,
      "vm-a",
      "vm-b",
      "right",
    );
    expect(result.status).toBe("controlled");
    expect(fixture.calls).toEqual([
      "interactive:none",
      "release:vm-a",
      "take:vm-b",
      "interactive:right",
    ]);
  });

  it("atomically observes a pane already held outside the workspace", async () => {
    const fixture = port({ held: true, owned: false });
    const result = await switchLocalVmWorkspaceControl(fixture.value, null, "vm-b", "right");
    expect(result.status).toBe("held-elsewhere");
    expect(fixture.calls).toEqual(["take:vm-b"]);
  });

  it("releases only a workspace-owned current pane during close", async () => {
    const fixture = port({ held: true, owned: true });
    await releaseLocalVmWorkspaceControl(fixture.value, null);
    expect(fixture.calls).toEqual([]);
    await releaseLocalVmWorkspaceControl(fixture.value, "vm-a");
    expect(fixture.calls).toEqual(["interactive:none", "release:vm-a"]);
  });

  it("releases the API hold even when native demotion fails", async () => {
    const fixture = port({ held: true, owned: true });
    fixture.value.setInteractive = async (contextId: string | null) => {
      fixture.calls.push(`interactive:${contextId ?? "none"}`);
      throw new Error("native viewer unavailable");
    };

    await expect(releaseLocalVmWorkspaceControl(fixture.value, "vm-a")).resolves.toMatchObject({
      held: false,
      released: true,
    });
    expect(fixture.calls).toEqual(["interactive:none", "release:vm-a"]);
  });

  it("revalidates and restores the same workspace-owned pane", async () => {
    const fixture = port({ held: true, owned: true });
    const result = await switchLocalVmWorkspaceControl(fixture.value, "vm-a", "vm-a", "left");
    expect(result.status).toBe("controlled");
    expect(fixture.calls).toEqual(["take:vm-a", "interactive:left"]);
  });

  it("demotes before releasing a newly taken hold when promotion fails", async () => {
    const fixture = port();
    fixture.value.setInteractive = async (contextId: string | null) => {
      fixture.calls.push(`interactive:${contextId ?? "none"}`);
      if (contextId === "right") throw new Error("viewer failed");
      return true;
    };
    await expect(
      switchLocalVmWorkspaceControl(fixture.value, null, "vm-b", "right"),
    ).rejects.toThrow("viewer failed");
    expect(fixture.calls).toEqual([
      "take:vm-b",
      "interactive:right",
      "interactive:none",
      "release:vm-b",
    ]);
  });
});

describe("Local VM workspace status", () => {
  const ready = {
    mode: "per-bot",
    max_instances: 2,
    container: "running",
    network: "loopback",
    security: "hardened",
    persistence: "durable",
    desktopReady: true,
    ready: true,
    viewer_url: "http://127.0.0.1:6080/vnc.html#password=secret",
    problem: "must not enter state",
  };

  it("retains only normalized readiness facts and drops URL and arbitrary text", () => {
    const status = sanitizeLocalVmWorkspaceStatus(ready);
    expect(status).toEqual({
      mode: "per-bot",
      maxInstances: 2,
      container: "running",
      network: "loopback",
      security: "hardened",
      persistence: "durable",
      desktopReady: true,
      ready: true,
    });
    expect(status).not.toHaveProperty("viewer_url");
    expect(status).not.toHaveProperty("problem");
  });

  it("fails closed when any required readiness guard is unsafe", () => {
    expect(sanitizeLocalVmWorkspaceStatus({ ...ready, network: "unsafe" }).ready).toBe(false);
    expect(sanitizeLocalVmWorkspaceStatus({ ...ready, desktopReady: false }).ready).toBe(false);
    expect(readyLocalVmViewerUrl({ ...ready, security: "unsafe" })).toBeNull();
  });

  it("returns a ready URL only for the immediate native-view handoff", () => {
    expect(readyLocalVmViewerUrl(ready)).toBe(ready.viewer_url);
  });
});

describe("Local VM viewer address (Settings: Watch screen)", () => {
  const ready = {
    mode: "shared",
    max_instances: 1,
    container: "running",
    network: "loopback",
    security: "hardened",
    persistence: "durable",
    desktopReady: true,
    ready: true,
    viewer_url: "http://127.0.0.1:6080/vnc.html#autoconnect=true&password=demo-invented-password",
  };
  const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });
  const reserved = () => ({ open: vi.fn(async (_url: string) => true), cancel: vi.fn() });

  it("keeps the viewer address, and the password in it, out of what a component stores", () => {
    const status = withoutViewerUrl<Record<string, unknown>>(ready);
    expect(status).not.toHaveProperty("viewer_url");
    expect(JSON.stringify(status)).not.toContain("demo-invented-password");
    expect(status).toMatchObject({ ready: true, mode: "shared", max_instances: 1 });
    expect(withoutViewerUrl(null)).toEqual({});
  });

  it("asks for the address on the status read that names the open, for the shared VM and for a bot's", () => {
    expect(localVmViewerPath()).toBe("/api/local-computer?viewer=open");
    expect(localVmViewerPath("b1")).toBe("/api/bots/b1/local-computer?viewer=open");
  });

  it("hands the address of a ready VM to the page reserved at the click", async () => {
    vi.stubGlobal("window", { location: { href: "http://127.0.0.1:4100/" } });
    const page = reserved();
    await expect(openLocalVmViewer(answer(ready), page)).resolves.toBe(true);
    expect(page.open).toHaveBeenCalledExactlyOnceWith(ready.viewer_url);
    expect(page.cancel).not.toHaveBeenCalled();
  });

  it("makes a full address of the path a server reached from elsewhere answers with", async () => {
    vi.stubGlobal("window", { location: { href: "https://sagax.example.com/settings" } });
    const page = reserved();
    await expect(openLocalVmViewer(answer({ ...ready, viewer_url: "/desktop-viewer#target=local%2Fshared" }), page)).resolves.toBe(true);
    expect(page.open).toHaveBeenCalledExactlyOnceWith("https://sagax.example.com/desktop-viewer#target=local%2Fshared");
  });

  it("opens nothing and gives the reserved page back when the VM is not ready or the read fails", async () => {
    vi.stubGlobal("window", { location: { href: "http://127.0.0.1:4100/" } });
    const reads = [
      answer({ ...ready, ready: false }),
      answer({ ...ready, security: "unsafe" }),
      answer({ ...ready, viewer_url: undefined }),
      answer({ error: "refused" }, 403),
      async () => { throw new Error("offline"); },
    ];
    for (const read of reads) {
      const page = reserved();
      await expect(openLocalVmViewer(read, page)).resolves.toBe(false);
      expect(page.open).not.toHaveBeenCalled();
      expect(page.cancel).toHaveBeenCalledOnce();
    }
  });

  it("falls back to the window's own link path when the bridge refuses this page", async () => {
    const open = vi.fn();
    vi.stubGlobal("window", { location: { href: "http://127.0.0.1:4100/" }, open });
    const page = { open: vi.fn(async () => { throw new Error("refused for this page"); }), cancel: vi.fn() };
    await expect(openLocalVmViewer(answer(ready), page)).resolves.toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith(ready.viewer_url, "_blank", "noopener,noreferrer");
  });
});
