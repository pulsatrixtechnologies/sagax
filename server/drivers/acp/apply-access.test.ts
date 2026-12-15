// #3519: an ACP engine's one-shot call signs in as the bot's turn does.
import { describe, expect, it, vi } from "vitest";

import type { TurnAccessInput } from "../../contracts.ts";
import { acpAuthenticationReady, applyAcpAccess } from "./apply-access.ts";
import { createInstanceText } from "./instance-text.ts";
import { namedEngineAccess } from "./named-engine-access.ts";
import type { AcpConfig, AcpSupport } from "./types.ts";

const access: TurnAccessInput = { via: "subscription", identity: "subscription:p1", engineHome: "/data/principals/p1/grok" };
const support = {
  applyAccess: (env: Record<string, string | undefined>, given: TurnAccessInput) => { env.HOME = given.engineHome; },
} as Pick<AcpSupport, "applyAccess">;

describe("applyAcpAccess", () => {
  it("points the child at the payer's own home, and leaves the server's own without an access", () => {
    const env: Record<string, string | undefined> = { HOME: "/server" };
    applyAcpAccess(env, support, "grokAgent", undefined, undefined);
    expect(env.HOME).toBe("/server");
    applyAcpAccess(env, support, "grokAgent", access, undefined);
    expect(env.HOME).toBe("/data/principals/p1/grok");
  });

  it("is what the one-shot call uses before its sign-in check reads the environment", async () => {
    const seen: Array<string | undefined> = [];
    const isAuthenticated = vi.fn(async (env: Record<string, string | undefined>) => { seen.push(env.HOME); return false; });
    const text = createInstanceText({
      support: { ...support, requireAuthenticationBeforeSpawn: true, isAuthenticated, loginNote: "Sign in to Grok again." } as unknown as AcpSupport,
      config: { cli: "grok", fullAuto: false } as unknown as AcpConfig,
      instanceId: "grok",
      driverKind: "grokAgent",
      childEnv: () => ({ HOME: "/server" }),
      getModels: () => ({ default: "grok", options: [{ id: "grok" }] }),
      getStartupModelRefresh: () => null,
    });
    await expect(text.generateMemoryText("capture", { access })).rejects.toThrow("Sign in to Grok again.");
    await expect(text.reviewPermission("review", undefined, access)).rejects.toThrow("Sign in to Grok again.");
    await expect(text.generateMemoryText("capture")).rejects.toThrow("Sign in to Grok again.");
    expect(seen).toEqual(["/data/principals/p1/grok", "/data/principals/p1/grok", "/server"]);
  });
});

describe("scoped ACP credentials", () => {
  const loginNote = "Sign in to the engine again.";
  const isAuthenticated = vi.fn(() => true);
  const scopedSupport = { ...namedEngineAccess("MISTRAL_API_KEY"), isAuthenticated, loginNote, requireAuthenticationBeforeSpawn: true } as unknown as AcpSupport;
  const config = { cli: "vibe", fullAuto: false } as AcpConfig;
  const accessWithoutHome = { ...access, engineHome: undefined };

  it.each([
    { kind: "vibeAgent", credential: "MISTRAL_API_KEY" },
    { kind: "kiroAgent", credential: "KIRO_API_KEY" },
    { kind: "commandCodeAgent", credential: "COMMAND_CODE_API_KEY" },
    { kind: "devinAgent", credential: "DEVIN_API_KEY" },
  ])("clears workspace credentials for $kind when access is provided by the server", ({ kind, credential }) => {
    const engineSupport = namedEngineAccess(credential);
    const workspace = { [credential]: "workspace-fixture" };
    const env: Record<string, string | undefined> = {
      HOME: "/server",
      ...workspace,
      [credential.toLowerCase()]: "inherited-fixture",
    };
    const serverAccess: TurnAccessInput = { via: "server", identity: "server" };

    applyAcpAccess(env, engineSupport, kind, undefined, workspace);
    expect(env[credential]).toBe("workspace-fixture");
    applyAcpAccess(env, engineSupport, kind, serverAccess, workspace);
    expect(env).toEqual({ HOME: "/server" });
  });

  it("leaves the environment intact when scoped access has no home and refuses with the login note", async () => {
    const env = { HOME: "/server", MISTRAL_API_KEY: "server-fixture" };
    const text = createInstanceText({
      support: scopedSupport,
      config,
      instanceId: "vibe",
      driverKind: "vibeAgent",
      childEnv: () => env,
      getModels: () => ({ default: "vibe", options: [{ id: "vibe" }] }),
      getStartupModelRefresh: () => null,
    });

    await expect(text.generateMemoryText("capture", { access: accessWithoutHome })).rejects.toThrow(loginNote);
    expect(env).toEqual({ HOME: "/server", MISTRAL_API_KEY: "server-fixture" });
    expect(isAuthenticated).not.toHaveBeenCalled();
  });

  it.each([
    { home: undefined, key: "scoped-fixture", ready: false },
    { home: access.engineHome, key: undefined, ready: false },
    { home: access.engineHome, key: "  ", ready: false },
    { home: access.engineHome, key: "scoped-fixture", ready: true },
  ])("requires both a scoped home and a nonblank credential ($ready)", ({ home, key, ready }) => {
    const env = { MISTRAL_API_KEY: key };
    expect(acpAuthenticationReady(scopedSupport, env, config, "vibe", { ...access, engineHome: home }, true)).toBe(ready);
    expect(isAuthenticated).not.toHaveBeenCalled();
  });
});
