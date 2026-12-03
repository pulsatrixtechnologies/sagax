import type { ExecFileOptions } from "node:child_process";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  output: "auto",
  fallback: false,
  calls: [] as Array<{ cli: string; args: string[]; options: ExecFileOptions }>,
}));

// Only synthetic network interfaces and an offline child may be reached.
vi.mock("node:child_process", async (original) => {
  const native = await original<typeof import("node:child_process")>();
  const { fileURLToPath } = await import("node:url");
  const script = fileURLToPath(new URL("./fixtures/tailscale-cli.mjs", import.meta.url));
  return {
    ...native,
    execFile(cli: string, args: string[], options: ExecFileOptions, callback: (error: Error | null, stdout: string, stderr: string) => void) {
      fixture.calls.push({ cli, args, options });
      if (cli !== "/usr/bin/tailscale" && !(fixture.fallback && cli === "/opt/homebrew/bin/tailscale")) {
        queueMicrotask(() => callback(Object.assign(new Error("ENOENT"), { code: "ENOENT" }), "", ""));
        return;
      }
      return native.execFile(process.execPath, [script, ...args], {
        ...options,
        encoding: "utf8",
        env: { ...options.env, FAKE_TAILSCALE_OUTPUT: fixture.output },
      }, callback);
    },
  };
});

vi.mock("node:os", async (original) => ({
  ...await original<typeof import("node:os")>(),
  networkInterfaces: () => ({
    utun0: [{ family: "IPv4", internal: false, address: "100.64.0.7" }],
  }),
}));

import { CONTROL_TOKEN_HEADER, createControlServer } from "../src/control.ts";
import { DeviceRegistry } from "../src/devices.ts";
import { refreshTailnetName, setTailnetName, tailnetName, tailscaleCandidates } from "../src/listener.ts";

let control: Server | undefined;

beforeEach(() => {
  fixture.calls = [];
  fixture.output = "auto";
  fixture.fallback = false;
  setTailnetName(null);
  vi.stubEnv("PATH", "/usr/bin:/bin");
  for (const name of ["SHLVL", "TERM", "TERM_PROGRAM", "PS1"]) vi.stubEnv(name, undefined);
  vi.stubEnv("TAILSCALE_BE_CLI", "0");
});

afterEach(async () => {
  if (control) await new Promise<void>((resolve) => control!.close(() => resolve()));
  control = undefined;
  vi.unstubAllEnvs();
});

describe("Tailscale CLI probe (never the macOS app)", () => {
  it("never lists the macOS app executable among candidates", () => {
    expect(tailscaleCandidates().some((cli) => /Tailscale\.app/i.test(cli))).toBe(false);
  });

  it("refreshes the real control endpoint from the CLI only", async () => {
    fixture.output = "auto";
    control = createControlServer({
      devices: new DeviceRegistry(),
      controlToken: () => "fixture-control-token",
      companionPort: 8787,
      discovery: () => ({ advertising: false, name: "Fixture" }),
      refreshTailscale: () => refreshTailnetName(),
    });
    await new Promise<void>((resolve) => control!.listen(0, "127.0.0.1", () => resolve()));
    const port = (control.address() as { port: number }).port;
    const res = await fetch(`http://127.0.0.1:${port}/tailscale/refresh`, {
      method: "POST",
      headers: { [CONTROL_TOKEN_HEADER]: "fixture-control-token" },
    });
    expect(res.status).toBe(200);
    expect(fixture.calls.every((call) => !/Tailscale\.app/i.test(String(call.cli)))).toBe(true);
    expect(tailnetName()).toMatch(/\.ts\.net$/);
  });

  it("coalesces concurrent refreshes", async () => {
    fixture.output = "auto";
    await Promise.all([refreshTailnetName(), refreshTailnetName()]);
    expect(tailnetName()).toMatch(/\.ts\.net$/);
  });
});
