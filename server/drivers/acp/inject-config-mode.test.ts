import { chmodSync, mkdirSync, mkdtempSync, lstatSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ensureGrokInjectSlug } from "./grok.ts";
import { ensureKimiInjectAlias } from "./kimi.ts";

const dirs: string[] = [];
function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

// A host whose key comes from the environment, so the written block really holds the (invented) key.
const MODEL = "unsloth::demo-model";
const KEY = "demo-invented-key";
const posix = process.platform !== "win32";

function mode(path: string): number {
  return statSync(path).mode & 0o777;
}

describe("an injected local model's engine config", () => {
  it("writes Kimi's config.toml for its owner only, and tightens one an older run left broader", () => {
    const root = temp("demo-kimi-config-");
    const path = join(root, "config.toml");
    writeFileSync(path, "[ui]\nscreen_mode = \"minimal\"\n", { mode: 0o644 });

    ensureKimiInjectAlias(MODEL, { KIMI_CODE_HOME: root, UNSLOTH_STUDIO_AUTH_TOKEN: KEY });

    const text = readFileSync(path, "utf8");
    expect(text).toContain("[providers.unsloth]");
    expect(text).toContain(`api_key = "${KEY}"`);
    expect(text).toContain("screen_mode");
    if (posix) expect(mode(path)).toBe(0o600);
  });

  it("writes a new Kimi config.toml for its owner only", () => {
    const root = temp("demo-kimi-new-config-");
    const path = join(root, "config.toml");

    ensureKimiInjectAlias(MODEL, { KIMI_CODE_HOME: root, UNSLOTH_STUDIO_AUTH_TOKEN: KEY });

    expect(readFileSync(path, "utf8")).toContain(`api_key = "${KEY}"`);
    if (posix) expect(mode(path)).toBe(0o600);
  });

  it("tightens Kimi's config.toml when it only patches an alias an older run wrote", () => {
    const root = temp("demo-kimi-patch-config-");
    const path = join(root, "config.toml");
    const old = [
      "[providers.unsloth]",
      `type = "openai_legacy"`,
      `base_url = "http://127.0.0.1:8888/v1"`,
      `api_key = "${KEY}"`,
      "",
      `[models."unsloth/demo-model"]`,
      `provider = "unsloth"`,
      `model = "demo-model"`,
      "",
    ].join("\n");
    writeFileSync(path, old, { mode: 0o644 });

    ensureKimiInjectAlias(MODEL, { KIMI_CODE_HOME: root, UNSLOTH_STUDIO_AUTH_TOKEN: KEY });

    expect(readFileSync(path, "utf8")).toContain(`protocol = "openai"`);
    if (posix) expect(mode(path)).toBe(0o600);
  });

  it("writes the Grok config.toml for its owner only, and tightens one an older run left broader", () => {
    const root = temp("demo-grok-config-");
    const path = join(root, "config.toml");
    writeFileSync(path, "[ui]\nscreen_mode = \"minimal\"\n", { mode: 0o644 });

    ensureGrokInjectSlug(MODEL, { GROK_HOME: root, UNSLOTH_STUDIO_AUTH_TOKEN: KEY });

    const text = readFileSync(path, "utf8");
    expect(text).toContain(`api_key = "${KEY}"`);
    expect(text).toContain("screen_mode");
    if (posix) expect(mode(path)).toBe(0o600);
  });

  it.skipIf(!posix)("tightens a config.toml that already declares the model, without rewriting it", () => {
    const grok = temp("demo-grok-held-config-");
    const kimi = temp("demo-kimi-held-config-");
    const env = { GROK_HOME: grok, KIMI_CODE_HOME: kimi, UNSLOTH_STUDIO_AUTH_TOKEN: KEY };
    ensureGrokInjectSlug(MODEL, env);
    ensureKimiInjectAlias(MODEL, env);
    for (const root of [grok, kimi]) chmodSync(join(root, "config.toml"), 0o644);
    const before = [grok, kimi].map((root) => readFileSync(join(root, "config.toml"), "utf8"));

    ensureGrokInjectSlug(MODEL, env);
    ensureKimiInjectAlias(MODEL, env);

    expect([grok, kimi].map((root) => readFileSync(join(root, "config.toml"), "utf8"))).toEqual(before);
    expect(mode(join(grok, "config.toml"))).toBe(0o600);
    expect(mode(join(kimi, "config.toml"))).toBe(0o600);
  });

  // Ours, not upstream's: a person who keeps the engine config as a link to a file elsewhere keeps that link.
  it.skipIf(!posix)("keeps a config.toml that is a link, and tightens the file it points to", () => {
    const root = temp("demo-grok-linked-config-");
    const elsewhere = join(root, "elsewhere");
    const home = join(root, "home");
    mkdirSync(elsewhere);
    mkdirSync(home);
    const real = join(elsewhere, "grok-config.toml");
    writeFileSync(real, "[ui]\nscreen_mode = \"minimal\"\n", { mode: 0o644 });
    symlinkSync(real, join(home, "config.toml"));

    ensureGrokInjectSlug(MODEL, { GROK_HOME: home, UNSLOTH_STUDIO_AUTH_TOKEN: KEY });

    expect(lstatSync(join(home, "config.toml")).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toContain(`api_key = "${KEY}"`);
    expect(mode(real)).toBe(0o600);
  });
});
