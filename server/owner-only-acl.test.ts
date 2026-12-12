import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  aclOutputIsOwnerOnly,
  ensureOwnerOnlyAcl,
  ensureOwnerOnlyDataDir,
  icaclsExecutable,
  isOwnerOnlyProtected,
  modeRequestsOwnerOnly,
  setOwnerOnlyAclTestHooks,
  OWNER_ONLY_ACL,
} from "./owner-only-acl.ts";
import { writeFileAtomic } from "./atomic.ts";

const dirs: string[] = [];
afterEach(() => {
  setOwnerOnlyAclTestHooks(null);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("aclOutputIsOwnerOnly (#5258)", () => {
  it("accepts owner + SYSTEM + Administrators and refuses Everyone", () => {
    const good = [
      String.raw`C:\data\config.json BUILTIN\Administrators:(F)`,
      String.raw`                 NT AUTHORITY\SYSTEM:(F)`,
      String.raw`                 DESKTOP\Ada:(F)`,
      "Successfully processed 1 files; Failed processing 0 files",
    ].join("\n");
    expect(aclOutputIsOwnerOnly(good)).toBe(true);

    const withEveryone = [
      String.raw`C:\data BUILTIN\Administrators:(OI)(CI)(F)`,
      String.raw`         NT AUTHORITY\SYSTEM:(OI)(CI)(F)`,
      String.raw`         DESKTOP\Ada:(OI)(CI)(F)`,
      String.raw`         Everyone:(OI)(CI)(RX)`,
      "Successfully processed 1 files; Failed processing 0 files",
    ].join("\n");
    expect(aclOutputIsOwnerOnly(withEveryone)).toBe(false);

    const sidForm = [
      String.raw`C:\data *S-1-5-32-544:(OI)(CI)(F)`,
      String.raw`         *S-1-5-18:(OI)(CI)(F)`,
      String.raw`         DESKTOP\Ada:(OI)(CI)(F)`,
    ].join("\n");
    expect(aclOutputIsOwnerOnly(sidForm)).toBe(true);
  });

  it("refuses Authenticated Users and BUILTIN\\Users", () => {
    const users = String.raw`C:\data BUILTIN\Users:(R)\n NT AUTHORITY\SYSTEM:(F)\n BUILTIN\Administrators:(F)\n DESKTOP\Ada:(F)`;
    expect(aclOutputIsOwnerOnly(users)).toBe(false);
    const auth = String.raw`C:\data NT AUTHORITY\Authenticated Users:(R)\n NT AUTHORITY\SYSTEM:(F)\n BUILTIN\Administrators:(F)\n DESKTOP\Ada:(F)`;
    expect(aclOutputIsOwnerOnly(auth)).toBe(false);
  });
});

describe("icaclsExecutable (#5601)", () => {
  it("resolves icacls.exe under SystemRoot\\System32, never a bare PATH name", () => {
    // Verification servers seal PATH to Node only. A bare "icacls" then
    // throws spawnSync ENOENT on the first owner-only write and the server
    // exits before /api/health (498 Windows e2e failures on main).
    expect(icaclsExecutable({ SystemRoot: "D:\\Windows" }).toLowerCase())
      .toBe("d:\\windows\\system32\\icacls.exe");
    expect(icaclsExecutable({ SYSTEMROOT: "C:\\Windows" }).toLowerCase())
      .toBe("c:\\windows\\system32\\icacls.exe");
    expect(icaclsExecutable({}).toLowerCase()).toBe("c:\\windows\\system32\\icacls.exe");
    expect(icaclsExecutable({ SystemRoot: "C:\\Windows\\" })).toMatch(/icacls\.exe$/i);
    expect(icaclsExecutable({ SystemRoot: "C:\\Windows" })).not.toMatch(/(^|[\\/])icacls$/i);
  });
});

describe("ensureOwnerOnlyAcl (#5258)", () => {
  it("is a no-op off Windows", () => {
    const calls: string[][] = [];
    setOwnerOnlyAclTestHooks({
      platform: "darwin",
      runner: (args) => {
        calls.push(args);
        return "";
      },
    });
    ensureOwnerOnlyAcl(join(tmpdir(), "unused"));
    expect(calls).toEqual([]);
  });

  it("keeps inherited access when installing the replacement grants fails", () => {
    const calls: string[][] = [];
    setOwnerOnlyAclTestHooks({ platform: "win32", runner: (args) => {
      calls.push(args);
      throw new Error("access denied");
    } });
    expect(() => ensureOwnerOnlyAcl("fixture", { directory: true })).toThrow("access denied");
    expect(calls.map((args) => args[1])).toEqual(["/grant:r"]);
  });

  it("grants owner, SYSTEM and Administrators before removing inherited access", () => {
    const calls: string[][] = [];
    setOwnerOnlyAclTestHooks({
      platform: "win32",
      runner: (args) => {
        calls.push(args);
        return "Successfully processed 1 files; Failed processing 0 files\n";
      },
    });
    ensureOwnerOnlyAcl(String.raw`C:\sagax-data`, { directory: true });
    expect(calls[1]).toEqual([String.raw`C:\sagax-data`, "/inheritance:r"]);
    expect(calls[0]?.[0]).toBe(String.raw`C:\sagax-data`);
    expect(calls[0]?.[1]).toBe("/grant:r");
    const grants = calls[0]!.slice(2).join(" ");
    expect(grants).toContain(`${OWNER_ONLY_ACL.SYSTEM_SID}:(OI)(CI)F`);
    expect(grants).toContain(`${OWNER_ONLY_ACL.ADMINISTRATORS_SID}:(OI)(CI)F`);
    expect(grants).toMatch(/:\(OI\)\(CI\)F/);
    expect(calls).toHaveLength(2);

    calls.length = 0;
    ensureOwnerOnlyAcl(String.raw`C:\sagax-data\config.json`);
    expect(calls[0]!.slice(2).every((grant) => grant.endsWith(":F"))).toBe(true);
  });
});

describe("ensureOwnerOnlyDataDir: a data folder at start", () => {
  const me = userInfo().username;
  const LOCKED = [
    `C:\\sagax-data DESKTOP\\${me}:(OI)(CI)(F)`,
    String.raw`              NT AUTHORITY\SYSTEM:(OI)(CI)(F)`,
    String.raw`              BUILTIN\Administrators:(OI)(CI)(F)`,
    "Successfully processed 1 files; Failed processing 0 files",
  ].join("\n");
  // a Windows in French names SYSTEM and Administrators in its own words
  const LOCKED_FR = [
    `C:\\sagax-data DESKTOP\\${me}:(OI)(CI)(F)`,
    String.raw`              AUTORITE NT\Système:(OI)(CI)(F)`,
    String.raw`              BUILTIN\Administrateurs:(OI)(CI)(F)`,
    "1 fichiers correctement traités ; échec du traitement de 0 fichiers",
  ].join("\n");
  const INHERITED = [
    `C:\\sagax-data DESKTOP\\${me}:(I)(OI)(CI)(F)`,
    String.raw`              NT AUTHORITY\SYSTEM:(I)(OI)(CI)(F)`,
    String.raw`              BUILTIN\Administrators:(I)(OI)(CI)(F)`,
    "Successfully processed 1 files; Failed processing 0 files",
  ].join("\n");
  const stopped = () => Object.assign(new Error("spawnSync icacls.exe ETIMEDOUT"), { code: "ETIMEDOUT", signal: "SIGTERM" });
  const reads = (args: string[]) => args.length === 1;

  it("is a no-op off Windows", () => {
    const calls: string[][] = [];
    setOwnerOnlyAclTestHooks({ platform: "darwin", runner: (args) => { calls.push(args); return ""; } });
    ensureOwnerOnlyDataDir(join(tmpdir(), "unused"));
    expect(calls).toEqual([]);
  });

  it("only reads a folder that already carries the policy as its own entries, in any Windows language", () => {
    for (const current of [LOCKED, LOCKED_FR]) {
      const calls: string[][] = [];
      setOwnerOnlyAclTestHooks({ platform: "win32", runner: (args) => { calls.push(args); return current; } });
      ensureOwnerOnlyDataDir(String.raw`C:\sagax-data`);
      // one read, no grant, no inheritance change: nothing under the folder is walked
      expect(calls).toEqual([[String.raw`C:\sagax-data`]]);
    }
  });

  it("applies the policy, grants first, when the entries are inherited from the parent", () => {
    const calls: string[][] = [];
    setOwnerOnlyAclTestHooks({ platform: "win32", runner: (args) => { calls.push(args); return reads(args) ? INHERITED : ""; } });
    ensureOwnerOnlyDataDir(String.raw`C:\sagax-data`);
    expect(calls.map((args) => args[1])).toEqual([undefined, "/grant:r", "/inheritance:r"]);
    expect(calls[1]!.slice(2).every((grant) => grant.endsWith(":(OI)(CI)F"))).toBe(true);
  });

  it("applies the policy when someone else has access, or when the folder cannot be read", () => {
    const another = LOCKED.replace(`${me}:(OI)`, "SomeoneElse:(OI)");
    const fourth = `${LOCKED_FR}\n              Tout le monde:(OI)(CI)(F)`;
    const everyoneReads = `${LOCKED}\n              Everyone:(OI)(CI)(RX)`;
    for (const current of [everyoneReads, fourth, another, null]) {
      const calls: string[][] = [];
      setOwnerOnlyAclTestHooks({ platform: "win32", runner: (args) => {
        calls.push(args);
        if (!reads(args)) return "";
        if (current === null) throw new Error("cannot read");
        return current;
      } });
      ensureOwnerOnlyDataDir(String.raw`C:\sagax-data`);
      expect(calls.map((args) => args[1])).toEqual([undefined, "/grant:r", "/inheritance:r"]);
    }
  });

  it("goes on with the start when a call is stopped at its time limit, and finishes in the background", () => {
    for (const slow of ["/grant:r", "/inheritance:r"]) {
      const later: string[][][] = [];
      setOwnerOnlyAclTestHooks({
        platform: "win32",
        runner: (args) => {
          if (reads(args)) return INHERITED;
          if (args[1] === slow) throw stopped();
          return "";
        },
        background: (calls) => { later.push(calls); },
      });
      expect(() => ensureOwnerOnlyDataDir(String.raw`C:\sagax-data`)).not.toThrow();
      // the same two calls, whole and in order, with no time limit this time
      expect(later).toHaveLength(1);
      expect(later[0]!.map((args) => args[1])).toEqual(["/grant:r", "/inheritance:r"]);
      expect(later[0]!.every((args) => args[0] === String.raw`C:\sagax-data`)).toBe(true);
    }
  });

  it("still stops the start on any other failure, and starts nothing in the background", () => {
    const later: string[][][] = [];
    setOwnerOnlyAclTestHooks({
      platform: "win32",
      runner: (args) => { if (reads(args)) return INHERITED; throw new Error("access denied"); },
      background: (calls) => { later.push(calls); },
    });
    expect(() => ensureOwnerOnlyDataDir(String.raw`C:\sagax-data`)).toThrow("access denied");
    expect(later).toEqual([]);
  });

  // #7195: ENOBUFS+SIGTERM and SIGTERM-only must stop the start, not continue.
  // Only ETIMEDOUT (execFileSync timeout) continues in the background.
  it("stops the start on ENOBUFS with SIGTERM and on SIGTERM with no code (#7195)", () => {
    const enobufsSigterm = () => Object.assign(new Error("ENOBUFS"), { code: "ENOBUFS", signal: "SIGTERM" });
    const sigtermNoCode = () => Object.assign(new Error("SIGTERM"), { signal: "SIGTERM" });

    for (const [label, makeError] of [["ENOBUFS+SIGTERM", enobufsSigterm], ["SIGTERM no code", sigtermNoCode]] as const) {
      const later: string[][][] = [];
      setOwnerOnlyAclTestHooks({
        platform: "win32",
        runner: (args) => {
          if (reads(args)) return INHERITED;
          throw makeError();
        },
        background: (calls) => { later.push(calls); },
      });
      expect(() => ensureOwnerOnlyDataDir(String.raw`C:\sagax-data`), label).toThrow();
      expect(later, label).toEqual([]);
    }
  });

  // #7195: a Windows that names one group in another language (e.g. English
  // SYSTEM but Spanish Administrators) must still read only the folder.
  // The fix requires both English names before calling aclOutputIsOwnerOnly.
  it("only reads a folder whose English names are mixed with another language (#7195)", () => {
    // A Windows in Spanish names Administrators "Administradores" but keeps
    // "NT AUTHORITY\SYSTEM" in English. Before the fix, englishNames matched
    // on the single English name, aclOutputIsOwnerOnly then failed (no
    // "builtin\administrators"), and the folder was walked every start.
    const LOCKED_ES = [
      `C:\\sagax-data DESKTOP\\${me}:(OI)(CI)(F)`,
      String.raw`              NT AUTHORITY\SYSTEM:(OI)(CI)(F)`,
      String.raw`              BUILTIN\Administradores:(OI)(CI)(F)`,
      "1 archivos procesados correctamente; 0 fallidos",
    ].join("\n");
    const calls: string[][] = [];
    setOwnerOnlyAclTestHooks({ platform: "win32", runner: (args) => { calls.push(args); return LOCKED_ES; } });
    ensureOwnerOnlyDataDir(String.raw`C:\sagax-data`);
    // one read, no grant: the shape check passes and the folder is not walked
    expect(calls).toEqual([[String.raw`C:\sagax-data`]]);
  });

  it.runIf(process.platform === "win32")("on Windows: locks a new folder once, then only reads it", () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-acl-start-"));
    dirs.push(dir);
    writeFileSync(join(dir, "fixture.txt"), "existing");
    ensureOwnerOnlyDataDir(dir);
    expect(isOwnerOnlyProtected(dir, "directory")).toBe(true);
    const calls: string[][] = [];
    const real = execFileSync;
    setOwnerOnlyAclTestHooks({ runner: (args) => { calls.push(args); return real(icaclsExecutable(), args, { encoding: "utf8", windowsHide: true }); } });
    ensureOwnerOnlyDataDir(dir);
    expect(calls).toEqual([[dir]]);
    expect(readFileSync(join(dir, "fixture.txt"), "utf8")).toBe("existing");
  });
});

describe("isOwnerOnlyProtected / writeFileAtomic (#5258)", () => {
  it.skipIf(process.platform === "win32")("reads POSIX mode bits off Windows", () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-acl-"));
    dirs.push(dir);
    const path = join(dir, "secret.json");
    writeFileSync(path, "x", { mode: 0o600 });
    chmodSync(path, 0o600);
    expect(isOwnerOnlyProtected(path)).toBe(true);
    chmodSync(path, 0o644);
    expect(isOwnerOnlyProtected(path)).toBe(false);
  });

  it.runIf(process.platform === "win32")("keeps pre-existing inherited files usable when hardening the directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-acl-upgrade-"));
    dirs.push(dir);
    const file = join(dir, "fixture.txt");
    writeFileSync(file, "existing");
    ensureOwnerOnlyAcl(dir, { directory: true });
    expect(isOwnerOnlyProtected(dir)).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("existing");
    writeFileAtomic(file, "updated", { mode: 0o600 });
    expect(readFileSync(file, "utf8")).toBe("updated");
  });

  it("recognizes requests for owner-only access on every platform", () => {
    expect(modeRequestsOwnerOnly(0o600)).toBe(true);
    expect(modeRequestsOwnerOnly(0o644)).toBe(false);
    expect(modeRequestsOwnerOnly(undefined)).toBe(false);
  });

  it("ensureDirs asks for a directory ACL on each data folder", async () => {
    const calls: string[][] = [];
    setOwnerOnlyAclTestHooks({
      platform: "win32",
      runner: (args) => {
        calls.push(args);
        return "Successfully processed 1 files; Failed processing 0 files\n";
      },
    });
    const dir = mkdtempSync(join(tmpdir(), "sagax-acl-dirs-"));
    dirs.push(dir);
    const { ensureOwnerOnlyAcl: lock } = await import("./owner-only-acl.ts");
    for (const name of ["root", "events", "native"]) {
      const path = join(dir, name);
      mkdirSync(path, { recursive: true, mode: 0o700 });
      lock(path, { directory: true });
    }
    expect(calls.filter((args) => args[1] === "/inheritance:r")).toHaveLength(3);
    expect(calls.some((args) => args.includes("/grant:r") && args.some((part) => part.includes("(OI)(CI)F")))).toBe(true);
  });

  it("writeFileAtomic with mode 0o600 applies the Windows ACL after the rename", () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-acl-write-"));
    dirs.push(dir);
    const path = join(dir, "secret.json");
    const calls: string[][] = [];
    setOwnerOnlyAclTestHooks({
      platform: "win32",
      runner: (args) => {
        calls.push(args);
        return [
          `${args[0]} BUILTIN\\Administrators:(F)`,
          "                 NT AUTHORITY\\SYSTEM:(F)",
          "                 DESKTOP\\Ada:(F)",
          "Successfully processed 1 files; Failed processing 0 files",
        ].join("\n");
      },
    });
    writeFileAtomic(path, "secret", { mode: 0o600 });
    expect(calls.some((args) => args[0] === path && args[1] === "/inheritance:r")).toBe(true);
    expect(calls.some((args) => args[0] === path && args[1] === "/grant:r")).toBe(true);
    expect(isOwnerOnlyProtected(path)).toBe(true);
  });
});
