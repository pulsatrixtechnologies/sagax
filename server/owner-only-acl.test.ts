import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type DirectoryCommand as Command,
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
  // #7195: Windows returns SIDs directly now. Model the same accounts on
  // localized hosts at that boundary, without trusting a display-name parser.
  const dir = String.raw`C:\data folder\Ada's [test] $dir`;
  const owner = "S-1-5-21-1-2-3-1001";
  const system = "S-1-5-18";
  const admins = "S-1-5-32-544";
  const everyone = "S-1-1-0";
  const grant = (sid: string) => `${sid}:AccessAllowed:3:2032127`;
  const listing = (...sids: string[]) => [owner, "True", ...sids.map(grant), ""].join("\r\n");
  const locked = listing(owner, system, admins);
  const inherited = locked.replace("True", "False").replaceAll(":3:", ":19:");
  const publicAcl = listing(owner, system, everyone);
  const script = (command: Command) => command.args.at(-1)!;
  const writes = (command: Command) => script(command).includes("::SetAccessControl(");
  // A real execFileSync timeout includes SIGTERM. A signal alone is a different failure.
  const timeout = () => Object.assign(new Error("timeout"), { code: "ETIMEDOUT", signal: "SIGTERM" });

  function record(current: string | Error, after: string | Error = locked) {
    const calls: Command[] = [];
    setOwnerOnlyAclTestHooks({
      platform: "win32",
      directory: (command) => {
        calls.push(command);
        const result = writes(command) ? after : current;
        if (result instanceof Error) throw result;
        return result;
      },
    });
    return calls;
  }

  it("is a no-op off Windows", () => {
    const calls = record(publicAcl);
    setOwnerOnlyAclTestHooks({ platform: "darwin" });
    ensureOwnerOnlyDataDir(dir);
    expect(calls).toEqual([]);
  });

  // These are the SID projections of the English, French, German and mixed
  // Spanish listings. Account order and language must not affect the read.
  it.each([
    ["NT AUTHORITY\\SYSTEM", "BUILTIN\\Administrators", locked],
    ["AUTORITE NT\\Système", "BUILTIN\\Administrateurs", listing(admins, owner, system)],
    ["NT-AUTORITÄT\\SYSTEM", "VORDEFINIERT\\Administratoren", listing(system, admins, owner)],
    ["NT AUTHORITY\\SYSTEM", "BUILTIN\\Administradores", listing(owner, admins, system)],
  ])("only reads a protected folder with %s and %s (#7195)", (systemName, adminName, current) => {
    const calls = record(current);
    ensureOwnerOnlyDataDir(dir);
    expect(calls.map(writes)).toEqual([false]);
    const read = calls[0]!;
    expect(read.file).toMatch(/\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
    expect(read.options.windowsHide).toBe(true);
    expect(read.options.env.SAGAX_ACL_PATH).toBe(dir);
    expect(script(read)).toContain("WindowsIdentity]::GetCurrent().User");
    expect(script(read)).toContain("$ace.SecurityIdentifier.Value");
    for (const name of [systemName, adminName, dir]) expect(script(read)).not.toContain(name);
  });

  it("replaces owner + SYSTEM + Everyone full control and verifies the result (#7424)", () => {
    const calls = record(publicAcl);
    ensureOwnerOnlyDataDir(dir);
    expect(calls.map(writes)).toEqual([false, true]);
    const failed = record(publicAcl, publicAcl);
    expect(() => ensureOwnerOnlyDataDir(dir)).toThrow("verification failed");
    expect(failed.map(writes)).toEqual([false, true]);
  });

  it.each(["Ada", "Ada.", "Ada+", "xAda", "AdaX", "Adaa"])(
    "never treats a display name (%s) as owner identity", (name) => {
      // Names with regex punctuation or matching suffixes used to influence
      // the owner check. Neither a name in the token nor an ACE is a SID.
      for (const acl of [locked.replaceAll(owner, name), listing("DOMAIN\\" + name, system, admins)]) {
        const calls = record(acl);
        ensureOwnerOnlyDataDir(dir);
        expect(calls.map(writes)).toEqual([false, true]);
      }
    },
  );

  // #7195: exact SID equality supersedes the username regex. A prefix,
  // punctuation match or identical account name in another domain cannot pass.
  it.each([
    ["same account number in another domain", listing("S-1-5-21-4-5-6-1001", system, admins)],
    ["longer owner SID", listing(owner + "0", system, admins)],
    ["shorter owner SID", listing(owner.slice(0, -1), system, admins)],
    ["SYSTEM replaced", listing(owner, everyone, admins)],
    ["English Administrators lookalike", listing(owner, system, admins + "0")],
    ["duplicate SYSTEM", listing(owner, system, system)],
    ["extra full access", listing(owner, admins, system, everyone)],
    ["extra read", locked + "S-1-1-0:AccessAllowed:3:1179785"],
    ["inherited entries", inherited],
    ["inheritance enabled", locked.replace("True", "False")],
    ["inherited flag", locked.replace(":3:", ":19:")],
    ["inherit only", locked.replace(":3:", ":11:")],
    ["deny", locked.replace("AccessAllowed", "AccessDenied")],
    ["missing full control", locked.replace("2032127", "1179785")],
    // A slow read still attempts verified repair. Command errors use icacls below.
    ["slow read", timeout()],
  ] as const)("repairs %s with all grants prepared before inheritance removal", (_, current) => {
    const calls = record(current);
    ensureOwnerOnlyDataDir(dir);
    expect(calls.map(writes)).toEqual([false, true]);
    const repair = script(calls[1]!);
    expect(repair).toContain("DirectorySecurity]::new()");
    expect(repair).toContain("foreach ($sid in @($owner,");
    for (const sid of [system, admins]) expect(repair).toContain(`SecurityIdentifier]::new('${sid}')`);
    expect(repair).toContain("'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'");
    expect(repair).toMatch(/AddAccessRule.*?SetAccessRuleProtection\(\$true, \$false\).*?::SetAccessControl.*?::GetAccessControl/s);
  });

  it("accepts one SYSTEM grant when the process itself runs as SYSTEM", () => {
    const calls = record(listing(system, admins).replace(owner, system));
    ensureOwnerOnlyDataDir(dir);
    expect(calls.map(writes)).toEqual([false]);
  });

  // A single DACL write replaces the old pair of commands. Retry that exact
  // write (including verification) and never issue a separate inheritance call.
  it.each(["success", "grant failure", "public readback"])("retries only the timed-out write, background %s", (outcome) => {
    const success = outcome === "success";
    const calls = record(inherited, timeout());
    const later: Command[] = [];
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      setOwnerOnlyAclTestHooks({ background: (command, done) => {
        later.push(command);
        done(outcome === "grant failure" ? new Error("grant failed") : null, success ? locked : publicAcl);
      } });
      expect(() => ensureOwnerOnlyDataDir(dir)).not.toThrow();
      expect(calls.map(writes)).toEqual([false, true]);
      expect(later).toEqual([calls[1]]);
      expect(script(later[0]!)).toMatch(/ErrorActionPreference = 'Stop'.*AddAccessRule.*SetAccessRuleProtection.*::SetAccessControl/s);
      expect(logged).toHaveBeenCalledTimes(success ? 1 : 2);
      if (!success) expect(logged).toHaveBeenLastCalledWith(expect.stringContaining("repair failed"));
    } finally {
      logged.mockRestore();
    }
  });

  // Policy denial can occur at launch or inside .NET. EACCES must now try
  // the original grant-first policy before startup can fail (#7424).
  it.each([{ code: "EACCES" }, { code: "ENOENT" }, { status: 1 }, {}])(
    "falls back to icacls for a PowerShell command error %j", (failure) => {
      const error = Object.assign(new Error("cannot read"), failure);
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        for (const readFailed of [true, false]) {
          const calls = record(readFailed ? error : inherited, error);
          const runner = vi.fn((_args: string[]) => "");
          setOwnerOnlyAclTestHooks({ runner });
          ensureOwnerOnlyDataDir(dir);
          expect(calls.map(writes)).toEqual(readFailed ? [false] : [false, true]);
          expect(runner.mock.calls.map(([args]) => args)).toEqual([
            [dir, "/grant:r", expect.stringMatching(/:\(OI\)\(CI\)F$/), `*${system}:(OI)(CI)F`, `*${admins}:(OI)(CI)F`],
            [dir, "/inheritance:r"],
          ]);
          expect(logged).toHaveBeenCalledWith(expect.stringContaining("Falling back to icacls"));
          logged.mockClear();
        }
      } finally {
        logged.mockRestore();
      }
    },
  );

  it.each([1, 2])("replays both icacls calls in order after call %i times out", (step) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const grantFails of [false, true]) {
        record(new Error("PowerShell unavailable"));
        const sync: string[][] = [];
        const later: string[][] = [];
        setOwnerOnlyAclTestHooks({
          runner: (args) => {
            if (sync.push(args) === step) throw timeout();
            return "";
          },
          asyncIcacls: (args, done) => {
            later.push(args);
            done(grantFails ? new Error("grant failed") : null);
          },
        });
        ensureOwnerOnlyDataDir(dir);
        expect(later).toEqual(grantFails ? [sync[0]] : [sync[0], [dir, "/inheritance:r"]]);
        if (grantFails) expect(logged).toHaveBeenLastCalledWith(expect.stringContaining("repair failed"));
      }
    } finally {
      logged.mockRestore();
    }
  });

  it.each([{ code: "EACCES" }, { code: "ENOBUFS", signal: "SIGTERM" }, { signal: "SIGTERM" }, { killed: true }])(
    "stops on icacls grant failure %j without dropping inheritance", (failure) => {
      record(new Error("PowerShell unavailable"));
      const error = Object.assign(new Error("icacls failed"), failure);
      const runner = vi.fn(() => { throw error; });
      const asyncIcacls = vi.fn();
      setOwnerOnlyAclTestHooks({ runner, asyncIcacls });
      expect(() => ensureOwnerOnlyDataDir(dir)).toThrow(error);
      expect(runner).toHaveBeenCalledTimes(1);
      expect(asyncIcacls).not.toHaveBeenCalled();
    },
  );

  it.each([
    { code: "ENOBUFS", signal: "SIGTERM" },
    { signal: "SIGTERM" },
    { killed: true },
    { killed: true, signal: "SIGTERM" },
  ])("stops startup without a retry for %j (#7195)", (failure) => {
    const error = Object.assign(new Error("grant failed"), failure);
    const calls = record(inherited, error);
    const background = vi.fn();
    setOwnerOnlyAclTestHooks({ background });
    expect(() => ensureOwnerOnlyDataDir(dir)).toThrow(error);
    expect(calls.map(writes)).toEqual([false, true]);
    // Policy denial is covered separately. Every remaining interruption is fatal on read too.
    const reads = record(error);
    expect(() => ensureOwnerOnlyDataDir(dir)).toThrow(error);
    expect(reads.map(writes)).toEqual([false]);
    expect(background).not.toHaveBeenCalled();
  });

  it.runIf(process.platform === "win32")("on Windows: a failed background grant preserves inherited access", () => {
    const folder = mkdtempSync(join(tmpdir(), "sagax-acl-failure-"));
    dirs.push(folder);
    const file = join(folder, "fixture.txt");
    writeFileSync(file, "existing");
    const read = () => execFileSync(icaclsExecutable(), [folder], { windowsHide: true });
    const before = read();
    let failed = false;
    setOwnerOnlyAclTestHooks({
      directory: (command) => {
        if (writes(command)) throw timeout();
        return inherited;
      },
      background: (command, done) => {
        // Fail the grant inside the actual script before it can persist the DACL.
        const args = command.args.map((arg) => arg.replace("$next.AddAccessRule($rule)", "$next.AddAccessRule($null)"));
        try {
          done(null, execFileSync(command.file, args, { ...command.options, stdio: "pipe" }));
        } catch (error) {
          failed = true;
          done(error as Error, "");
        }
      },
    });
    ensureOwnerOnlyDataDir(folder);
    expect(failed).toBe(true);
    expect(read()).toEqual(before);
    expect(readFileSync(file, "utf8")).toBe("existing");
  });

  // #7195: the localized icacls display is no longer the verification API.
  // Use the real SID reader and also prove an explicit public grant disappears.
  it.runIf(process.platform === "win32")("on Windows: repairs public access once and keeps inherited files readable", () => {
    const folder = mkdtempSync(join(tmpdir(), "sagax-acl-start-"));
    dirs.push(folder);
    const file = join(folder, "fixture.txt");
    writeFileSync(file, "existing");
    execFileSync(icaclsExecutable(), [folder, "/grant:r", "*S-1-1-0:(OI)(CI)F"], { windowsHide: true });
    const calls: boolean[] = [];
    setOwnerOnlyAclTestHooks({ directory: (command) => {
      calls.push(writes(command));
      return execFileSync(command.file, command.args, command.options);
    } });
    ensureOwnerOnlyDataDir(folder);
    expect(calls).toEqual([false, true]);
    calls.length = 0;
    ensureOwnerOnlyDataDir(folder);
    expect(calls).toEqual([false]);
    expect(readFileSync(file, "utf8")).toBe("existing");
    writeFileSync(file, "updated");
    expect(readFileSync(file, "utf8")).toBe("updated");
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
