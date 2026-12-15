import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  GUEST_CONFINED_CODEX_ARGS,
  chatgptPlanCodexArgs,
  codexAccessLaunch,
  codexShellDisabled,
  managedCodexArgs,
  ownerKeyCodexArgs,
} from "./launch-args.ts";

describe("codexShellDisabled", () => {
  it("requires shell, unified_exec and view_image all false", () => {
    expect(codexShellDisabled({ features: { shell_tool: false, unified_exec: false, view_image: false } })).toBe(true);
    expect(codexShellDisabled({ features: { shell_tool: false, unified_exec: false, view_image: true } })).toBe(false);
    expect(codexShellDisabled({})).toBe(false);
    expect(codexShellDisabled(null)).toBe(false);
  });
});

describe("codexAccessLaunch", () => {
  it("sets CODEX_HOME for a subscription home without owner key", () => {
    const env: Record<string, string | undefined> = {};
    expect(codexAccessLaunch(env, { via: "subscription", identity: "synthetic-bot", codexHome: "/tmp/synthetic-codex-home" })).toEqual({ ownerKey: false });
    expect(env.CODEX_HOME).toBe("/tmp/synthetic-codex-home");
  });

  it("sets CODEX_HOME to the person's own folder for a computer's model whose sign-in expired [D-20261210-021]", () => {
    const env: Record<string, string | undefined> = { OPENAI_API_KEY: undefined };
    expect(codexAccessLaunch(env, { via: "server", identity: "local:synthetic-person", codexHome: "/tmp/synthetic-person-codex" })).toEqual({ ownerKey: false });
    expect(env.CODEX_HOME).toBe("/tmp/synthetic-person-codex");
    expect(env.SAGAX_OWNER_OPENAI_API_KEY).toBeUndefined();
    // the server's own access names no folder: the instance's stays
    const own: Record<string, string | undefined> = {};
    codexAccessLaunch(own, { via: "server", identity: "server" });
    expect(own.CODEX_HOME).toBeUndefined();
  });

  it("makes the person's own folder for a computer's model when they never signed in to Codex [M-20261215-007]", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-local-row-"));
    try {
      const home = join(root, "principals", "synthetic-person", "codex");
      const env: Record<string, string | undefined> = {};
      expect(codexAccessLaunch(env, { via: "server", identity: "local:synthetic-person", codexHome: home })).toEqual({ ownerKey: false });
      expect(env.CODEX_HOME).toBe(home);
      // Codex refuses a CODEX_HOME that does not exist
      expect(existsSync(home)).toBe(true);
      if (process.platform !== "win32") expect(statSync(home).mode & 0o777).toBe(0o700);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("injects the owner key env for owner-key access", () => {
    const env: Record<string, string | undefined> = {};
    const result = codexAccessLaunch(env, {
      via: "owner-key",
      identity: "synthetic-owner",
      codexOwnerKey: true,
      environment: { SAGAX_OWNER_OPENAI_API_KEY: "sk-synthetic" },
    });
    expect(result).toEqual({ ownerKey: true });
    expect(env.SAGAX_OWNER_OPENAI_API_KEY).toBe("sk-synthetic");
  });

  it("returns no owner key when access is absent", () => {
    expect(codexAccessLaunch({}, undefined)).toEqual({ ownerKey: false });
  });
});

describe("provider argv helpers", () => {
  it("keeps plan, managed and owner-key argv shapes stable", () => {
    expect(chatgptPlanCodexArgs().join("\n")).toContain('model_provider="openai_chatgpt_plan"');
    expect(managedCodexArgs({ url: "https://company.example/v1", models: ["m1"] }).join("\n"))
      .toContain('model_providers.openmaus_company.base_url="https://company.example/v1"');
    expect(ownerKeyCodexArgs().join("\n")).toContain('model_provider="pulsa_owner"');
    expect(GUEST_CONFINED_CODEX_ARGS).toContain("features.shell_tool=false");
  });
});
