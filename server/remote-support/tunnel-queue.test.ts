// The tunnel's queue (#3430) and the short wait of a tunnel probe (#3505).
import { describe, expect, it } from "vitest";

import type { CommandResult, RunCommand } from "./remote-session-probe.ts";
import { createTunnelQueue, TUNNEL_PROBE_WAIT_MAX_MS, TUNNEL_QUEUE_WAIT_MAX_MS } from "./tunnel-queue.ts";

const KEY = "/keys/session-1";

function held() {
  const spawned: string[] = [];
  const releases: Array<() => void> = [];
  const run: RunCommand = (argv) => new Promise<CommandResult>((resolve) => {
    spawned.push(argv.join(" "));
    releases.push(() => resolve({ code: 0, stdout: "", stderr: "" }));
  });
  return { run, spawned, release: () => releases.shift()?.() };
}

describe("tunnel queue", () => {
  it("a call with its own short wait is refused busy after that wait, never sent, while the others keep the long one (#3505)", async () => {
    const { run, spawned, release } = held();
    const queue = createTunnelQueue({ run, waitMaxMs: 5_000 });
    const build = queue.submit(KEY, ["make", "build"], 1_000);
    const next = queue.submit(KEY, ["make", "test"], 1_000);
    const started = Date.now();
    const ping = await queue.submit(KEY, ["ping"], 1_000, () => true, 30);
    expect(ping).toEqual({ notSent: "busy" });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(spawned).toEqual(["make build"]);
    // the command that waited before the ping still gets its turn
    release();
    await build;
    await expect.poll(() => spawned).toEqual(["make build", "make test"]);
    release();
    expect(await next).toMatchObject({ code: 0 });
    expect(spawned).not.toContain("ping");
  });

  it("a call's own wait never passes the queue's", async () => {
    const { run, release } = held();
    const queue = createTunnelQueue({ run, waitMaxMs: 30 });
    const build = queue.submit(KEY, ["make", "build"], 1_000);
    const started = Date.now();
    expect(await queue.submit(KEY, ["ping"], 1_000, () => true, 60_000)).toEqual({ notSent: "busy" });
    expect(Date.now() - started).toBeLessThan(2_000);
    release();
    await build;
  });

  it("a free tunnel runs the short-wait call at once", async () => {
    const { run, spawned, release } = held();
    const queue = createTunnelQueue({ run });
    const ping = queue.submit(KEY, ["ping"], 1_000, () => true, 30);
    await expect.poll(() => spawned).toEqual(["ping"]);
    release();
    expect(await ping).toMatchObject({ code: 0 });
  });

  it("the probe's wait is a few seconds, far under a command's", () => {
    expect(TUNNEL_PROBE_WAIT_MAX_MS).toBeLessThanOrEqual(10_000);
    expect(TUNNEL_PROBE_WAIT_MAX_MS).toBeLessThan(TUNNEL_QUEUE_WAIT_MAX_MS / 10);
  });

  // #9928: a byte stream keeps its turn for as long as it is open, like a
  // command that runs: the calls behind it wait, and a closed session stops it.
  it("holds the tunnel for a stream until it is released", async () => {
    const ran: string[] = [];
    const queue = createTunnelQueue({ run: async (argv) => { ran.push(argv[0]!); return { code: 0, stdout: "", stderr: "" }; } });
    const held = await queue.hold("k");
    if ("notSent" in held) throw new Error("refused");
    const next = queue.submit("k", ["next"], 1_000);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ran).toEqual([]);
    held.release();
    held.release();
    await next;
    expect(ran).toEqual(["next"]);
  });

  it("a closing session stops the held stream and waits for its slot", async () => {
    const queue = createTunnelQueue({ run: async () => ({ code: 0, stdout: "", stderr: "" }) });
    const held = await queue.hold("k");
    if ("notSent" in held) throw new Error("refused");
    held.signal.addEventListener("abort", () => held.release());
    await queue.end("k");
    expect(held.signal.aborted).toBe(true);
    expect(await queue.hold("k", () => false)).toEqual({ notSent: "closed" });
  });
});
