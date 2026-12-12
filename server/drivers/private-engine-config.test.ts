import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// What the file system saw, and what it is told to refuse. `writes` holds the mode the file had at the instant bytes
// that carry the (invented) key reached it: null when that very call created the file.
const seen = vi.hoisted(() => ({
  key: "demo-invented-key",
  writes: [] as Array<number | null>,
  order: [] as string[],
  /** "throws": the chmod is refused (a file that belongs to another account). "ignored": it answers and changes
   * nothing (a disk that keeps no modes). There is no portable way to make a real file system do either to its owner. */
  chmod: "real" as "real" | "throws" | "ignored",
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const modeOf = (target: unknown): number | null => {
    try {
      return (typeof target === "number" ? actual.fstatSync(target) : actual.statSync(target as string)).mode & 0o777;
    } catch {
      return null;
    }
  };
  const note = (target: unknown, data: unknown) => {
    if (!String(data).includes(seen.key)) return;
    seen.writes.push(modeOf(target));
    seen.order.push("key");
  };
  const refused = () => {
    if (seen.chmod === "throws") throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
    return seen.chmod === "ignored";
  };
  const writeFileSync = ((...args: unknown[]) => {
    note(args[0], args[1]);
    return (actual.writeFileSync as (...rest: unknown[]) => void)(...args);
  }) as typeof actual.writeFileSync;
  const writeSync = ((...args: unknown[]) => {
    note(args[0], args[1]);
    return (actual.writeSync as (...rest: unknown[]) => number)(...args);
  }) as typeof actual.writeSync;
  const fchmodSync = ((fd: number, mode: number) => { if (!refused()) actual.fchmodSync(fd, mode); }) as typeof actual.fchmodSync;
  const chmodSync = ((path: string, mode: number) => { if (!refused()) actual.chmodSync(path, mode); }) as typeof actual.chmodSync;
  const mocked = { ...actual, writeFileSync, writeSync, fchmodSync, chmodSync };
  return { ...mocked, default: mocked };
});

const fs = await vi.importActual<typeof import("node:fs")>("node:fs");
const { setOwnerOnlyAclTestHooks } = await import("../owner-only-acl.ts");
const { writePrivateEngineConfig } = await import("./local-inject.ts");
const { ensureGrokInjectSlug } = await import("./acp/grok.ts");
const { ensureKimiInjectAlias } = await import("./acp/kimi.ts");

const dirs: string[] = [];
function temp(prefix: string): string {
  const dir = fs.mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  seen.writes.length = 0;
  seen.order.length = 0;
  seen.chmod = "real";
  setOwnerOnlyAclTestHooks(null);
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

// A host whose key comes from the environment, so the written block really holds the (invented) key.
const MODEL = "unsloth::demo-model";
const KEY = seen.key;
const OTHERS_SETTINGS = "[ui]\nscreen_mode = \"minimal\"\n";
const posix = process.platform !== "win32";
const mode = (path: string) => fs.statSync(path).mode & 0o777;

function warningsDuring(run: () => void): string[] {
  const logged: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
  try {
    run();
  } finally {
    console.warn = original;
  }
  return logged;
}

/** A config.toml another account of the computer can read, as an older run or the person left it. */
function broadConfig(prefix: string): { root: string; path: string } {
  const root = temp(prefix);
  const path = join(root, "config.toml");
  fs.writeFileSync(path, OTHERS_SETTINGS, { mode: 0o644 });
  fs.chmodSync(path, 0o644);
  return { root, path };
}

describe("the file a local model's key is written to", () => {
  // The key must never sit, even for the time between a write and a chmod, in a file others can read.
  it.skipIf(!posix)("is its owner's alone before the key reaches it, for a file found readable by others", () => {
    const grok = broadConfig("demo-grok-order-");
    ensureGrokInjectSlug(MODEL, { GROK_HOME: grok.root, UNSLOTH_STUDIO_AUTH_TOKEN: KEY });
    const kimi = broadConfig("demo-kimi-order-");
    ensureKimiInjectAlias(MODEL, { KIMI_CODE_HOME: kimi.root, UNSLOTH_STUDIO_AUTH_TOKEN: KEY });
    const plain = broadConfig("demo-engine-order-");
    writePrivateEngineConfig(plain.path, `api_key = "${KEY}"\n`);

    expect(seen.writes).toHaveLength(3);
    expect(seen.writes.map((at) => at?.toString(8))).toEqual(["600", "600", "600"]);
    for (const { path } of [grok, kimi, plain]) {
      expect(fs.readFileSync(path, "utf8")).toContain(KEY);
      expect(mode(path)).toBe(0o600);
    }
    // What the person had in the file is still there.
    expect(fs.readFileSync(grok.path, "utf8")).toContain("screen_mode");
  });

  it.skipIf(!posix)("replaces the whole content, shorter or longer than what was there", () => {
    const { path } = broadConfig("demo-engine-replace-");
    fs.writeFileSync(path, "x".repeat(4_000));
    writePrivateEngineConfig(path, `api_key = "${KEY}"\n`);
    expect(fs.readFileSync(path, "utf8")).toBe(`api_key = "${KEY}"\n`);
  });

  it.skipIf(!posix)("keeps a config.toml that is a link, and tightens the file it points to before the key reaches it", () => {
    const root = temp("demo-grok-linked-order-");
    const elsewhere = join(root, "elsewhere");
    const home = join(root, "home");
    fs.mkdirSync(elsewhere);
    fs.mkdirSync(home);
    const real = join(elsewhere, "grok-config.toml");
    fs.writeFileSync(real, OTHERS_SETTINGS, { mode: 0o644 });
    fs.chmodSync(real, 0o644);
    fs.symlinkSync(real, join(home, "config.toml"));

    ensureGrokInjectSlug(MODEL, { GROK_HOME: home, UNSLOTH_STUDIO_AUTH_TOKEN: KEY });

    expect(seen.writes.map((at) => at?.toString(8))).toEqual(["600"]);
    expect(fs.lstatSync(join(home, "config.toml")).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(real, "utf8")).toContain(KEY);
    expect(mode(real)).toBe(0o600);
  });

  // Reason: refusing the write when chmod cannot stick stopped a new local model before the prompt.
  // The system is still asked for 0600 and the mode is read back on the same descriptor. When the file
  // stays readable by others, the key is written anyway and one line says so, never the key or the folder.
  it.skipIf(!posix).each(["throws", "ignored"] as const)("writes the key and says once that the file stayed readable by others (the chmod %s)", (failure) => {
    const { root, path } = broadConfig("demo-grok-refused-");
    seen.chmod = failure;
    const logged = warningsDuring(() => {
      expect(() => ensureGrokInjectSlug(MODEL, { GROK_HOME: root, UNSLOTH_STUDIO_AUTH_TOKEN: KEY })).not.toThrow();
    });

    expect(seen.writes.map((at) => at?.toString(8))).toEqual(["644"]);
    expect(fs.readFileSync(path, "utf8")).toContain(KEY);
    expect(fs.readFileSync(path, "utf8")).toContain("screen_mode");
    expect(mode(path)).toBe(0o644);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("config.toml");
    expect(logged[0]).toContain("stayed readable by others");
    expect(logged[0]).not.toContain(KEY);
    expect(logged[0]).not.toContain(root);
    if (failure === "throws") expect(logged[0]).toContain("EPERM");
    else expect(logged[0]).not.toContain("EPERM");
  });

  it.skipIf(!posix)("names the file and the reason in that one line, and never the key or the folder", () => {
    const { root, path } = broadConfig("demo-kimi-refused-");
    seen.chmod = "throws";
    const logged = warningsDuring(() => {
      expect(() => ensureKimiInjectAlias(MODEL, { KIMI_CODE_HOME: root, UNSLOTH_STUDIO_AUTH_TOKEN: KEY })).not.toThrow();
    });
    expect(logged).toHaveLength(1);
    const message = logged[0] ?? "";
    expect(message).toContain("config.toml");
    expect(message).toContain("EPERM");
    expect(message).not.toContain(KEY);
    expect(message).not.toContain(root);
    expect(fs.readFileSync(path, "utf8")).toContain(KEY);
    expect(mode(path)).toBe(0o644);
  });

  // A file system that reports every file private already (mounted for one account) refuses the chmod and is fine.
  it.skipIf(!posix)("writes to a file that is already its owner's alone even where a chmod is refused", () => {
    const root = temp("demo-engine-private-");
    const path = join(root, "config.toml");
    fs.writeFileSync(path, OTHERS_SETTINGS, { mode: 0o600 });
    seen.chmod = "throws";
    writePrivateEngineConfig(path, `api_key = "${KEY}"\n`);
    expect(seen.writes.map((at) => at?.toString(8))).toEqual(["600"]);
  });

  // Windows has no modes: the owner-only ACL is the protection there (#5258), and it is set before the key too.
  it("sets the owner-only ACL before the key reaches the file", () => {
    const { path } = broadConfig("demo-engine-acl-order-");
    setOwnerOnlyAclTestHooks({ platform: "win32", runner: () => { seen.order.push("acl"); return ""; } });
    writePrivateEngineConfig(path, `api_key = "${KEY}"\n`);
    expect(seen.order.at(-1)).toBe("key");
    expect(seen.order.filter((step) => step === "acl").length).toBeGreaterThan(0);
    expect(seen.order.indexOf("acl")).toBeLessThan(seen.order.indexOf("key"));
  });
});
