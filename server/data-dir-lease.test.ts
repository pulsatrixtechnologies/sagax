import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireDataDirLease, closeHeldDirectoryLocks } from "./data-dir-lease.ts";
import { recordTempDir } from "./testing/temp-dirs.ts";

const MODULE_URL = pathToFileURL(join(process.cwd(), "server", "data-dir-lease.ts")).href;
const LEASE_NAME = "openmausbot-server.lease";
const dirs: string[] = [];

function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "omb-data-dir-lease-"));
  dirs.push(dir);
  return dir;
}

function leaseWorker(source: string) {
  const child = spawn(process.execPath, [
    "--no-warnings",
    "--experimental-strip-types",
    "--input-type=module",
    "--eval",
    source,
  ], { stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => (stderr += chunk));
  return {
    child,
    lines: createInterface({ input: child.stdout })[Symbol.asyncIterator](),
    exited: once(child, "exit"),
    stderr: () => stderr,
  };
}

async function workerLine(worker: ReturnType<typeof leaseWorker>): Promise<string> {
  const line = await worker.lines.next();
  if (line.done) throw new Error(`lease worker exited before replying: ${worker.stderr()}`);
  return line.value;
}

async function expectCleanExit(worker: ReturnType<typeof leaseWorker>): Promise<void> {
  const [code, signal] = await worker.exited;
  expect({ code, signal, stderr: worker.stderr() }).toEqual({ code: 0, signal: null, stderr: "" });
}

afterEach(() => {
  // A refused release leaves its lock connection open. Close it before the
  // shared setup removes the directory: Windows will not remove a folder
  // that contains an open database.
  closeHeldDirectoryLocks();
  for (const dir of dirs.splice(0)) recordTempDir(dir);
});

describe("Sagax data-directory lease", () => {
  it("holds one directory until its matching handle releases it", () => {
    const dir = tempDataDir();
    const lease = acquireDataDirLease(dir);
    const stored = JSON.parse(readFileSync(join(dir, LEASE_NAME), "utf8"));

    // boot/uptime identify which boot wrote the record, so a pid recycled
    // across a restart cannot be mistaken for a live owner. boot is null on
    // platforms that expose no boot id, so it is checked separately.
    // pidns/start (Linux only) tell a restarted container's reused pid from the owner.
    // lock: the owner holds the directory lock, which ends with its process.
    // mid: which machine wrote it. A host name is shared by two computers that
    // keep one name, so it cannot tell them apart, and the identifier is read
    // from the machine's own system rather than the shared data directory.
    const { boot, pidns, start, mid, ...rest } = stored;
    if (process.platform === "linux") {
      expect(pidns).toMatch(/^pid:\[\d+\]$/);
      expect(Number.isSafeInteger(start)).toBe(true);
    } else {
      expect({ pidns, start }).toEqual({ pidns: undefined, start: undefined });
    }
    expect(rest).toEqual({
      version: 1,
      pid: process.pid,
      host: hostname(),
      token: expect.stringMatching(/^[0-9a-f-]{36}$/),
      createdAt: expect.any(Number),
      uptime: expect.any(Number),
      lock: 1,
    });
    expect(boot === null || (typeof boot === "string" && boot.length > 0)).toBe(true);
    // An unavailable probe writes null. A successful one stores only the SHA-256 digest.
    expect(mid === null || (typeof mid === "string" && /^[0-9a-f]{64}$/.test(mid))).toBe(true);
    expect(Object.keys(stored).filter((key) => key !== "pidns" && key !== "start").sort()).toEqual(
      ["boot", "createdAt", "host", "lock", "mid", "pid", "token", "uptime", "version"],
    );
    expect(() => acquireDataDirLease(dir)).toThrow(/already using this data directory/i);

    expect(lease.release()).toBe(true);
    expect(lease.release()).toBe(false);
    const replacement = acquireDataDirLease(dir);
    expect(replacement.release()).toBe(true);
  });

  it("will not release a lease whose owner token changed", () => {
    const dir = tempDataDir();
    const path = join(dir, LEASE_NAME);
    const lease = acquireDataDirLease(dir);
    const original = JSON.parse(readFileSync(path, "utf8"));
    const replacement = { ...original, token: randomUUID() };
    unlinkSync(path);
    writeFileSync(path, `${JSON.stringify(replacement)}\n`, { mode: 0o600 });

    expect(() => lease.release()).toThrow(/will not release.*another process/i);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(replacement);
    // release() threw before it dropped the directory lock. The connection
    // stays open for the life of this process unless it is closed here.
    closeHeldDirectoryLocks();
  });

  it("allows only one live child process to own a shared directory", async () => {
    const dir = tempDataDir();
    const holderSource = `
      const { acquireDataDirLease } = await import(${JSON.stringify(MODULE_URL)});
      const lease = acquireDataDirLease(${JSON.stringify(dir)});
      process.stdout.write("acquired\\n");
      process.stdin.once("data", () => {
        lease.release();
        process.stdout.write("released\\n");
      });
    `;
    const holder = leaseWorker(holderSource);
    try {
      expect(await workerLine(holder)).toBe("acquired");
      const contender = leaseWorker(`
        const { acquireDataDirLease } = await import(${JSON.stringify(MODULE_URL)});
        try {
          acquireDataDirLease(${JSON.stringify(dir)});
          process.stdout.write(JSON.stringify({ acquired: true }) + "\\n");
        } catch (error) {
          process.stdout.write(JSON.stringify({ error: String(error?.message ?? error) }) + "\\n");
        }
      `);
      const result = JSON.parse(await workerLine(contender));
      await expectCleanExit(contender);
      expect(result.error).toMatch(/already using this data directory.*process/i);

      holder.child.stdin.end("release\n");
      expect(await workerLine(holder)).toBe("released");
      await expectCleanExit(holder);
      const after = acquireDataDirLease(dir);
      expect(after.release()).toBe(true);
    } finally {
      if (holder.child.exitCode === null) holder.child.kill("SIGKILL");
    }
  });

  it("recovers the complete lease left by a crashed child", async () => {
    const dir = tempDataDir();
    const crashed = leaseWorker(`
      const { acquireDataDirLease } = await import(${JSON.stringify(MODULE_URL)});
      acquireDataDirLease(${JSON.stringify(dir)});
      process.stdout.write("acquired\\n");
      process.exit(0);
    `);
    expect(await workerLine(crashed)).toBe("acquired");
    await expectCleanExit(crashed);

    const recovered = acquireDataDirLease(dir);
    expect(recovered.ownerPid).toBe(process.pid);
    expect(recovered.release()).toBe(true);
  });

  it("recovers the lease of a holder killed hard, and refuses a live one at once", async () => {
    const dir = tempDataDir();
    const holder = leaseWorker(`
      const { acquireDataDirLease } = await import(${JSON.stringify(MODULE_URL)});
      acquireDataDirLease(${JSON.stringify(dir)});
      process.stdout.write("acquired\\n");
      setInterval(() => {}, 1_000);
    `);
    try {
      expect(await workerLine(holder)).toBe("acquired");
      // #11349 names the holder and marks this computer only when the ID probe succeeded.
      const record = JSON.parse(readFileSync(join(dir, LEASE_NAME), "utf8"));
      const host = hostname().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const local = record.mid ? String.raw` \(this computer\)` : "";
      const expected = new RegExp(String.raw`^Sagax is already using this data directory \(process ${holder.child.pid} on ${host}${local}\)\. Close the other instance first\.$`);
      const started = Date.now();
      expect(() => acquireDataDirLease(dir)).toThrow(expected);
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      holder.child.kill("SIGKILL");
      await holder.exited;
    }
    const recovered = acquireDataDirLease(dir);
    expect(recovered.release()).toBe(true);
  });

  it("fails closed on a corrupt owner record", () => {
    const dir = tempDataDir();
    const path = join(dir, LEASE_NAME);
    writeFileSync(path, "not-json\n", { mode: 0o600 });

    expect(() => acquireDataDirLease(dir)).toThrow(/lease is invalid.*refusing to start/i);
    expect(readFileSync(path, "utf8")).toBe("not-json\n");
  });

  it("says once that it runs without the directory lock when the lock file is not a database, and keeps going", () => {
    // A lock file some other tool replaced with a plain file: SQLite cannot
    // take it (not a database). The server runs on the record protocol alone,
    // as before the lock, and now says so once instead of silently (#5961).
    // The line names neither the data directory nor the account.
    const dir = tempDataDir();
    const lockPath = join(dir, "openmausbot-server.lease.lock");
    writeFileSync(lockPath, "not a database\n", { mode: 0o600 });
    const warnings = watchConsoleWarnings();
    try {
      const lease = acquireDataDirLease(dir);
      expect(lease.ownerPid).toBe(process.pid);
      expect(warnings.lines()).toEqual([
        "[data-dir-lease] Sagax runs without its directory lock (the lock file is not a database); the data-directory lease record alone decides who holds the directory.",
      ]);
      expect(warnings.lines()[0]).not.toContain(dir);
      expect(warnings.lines()[0]).not.toContain(lockPath);

      // A second lease in the same process: the same reason makes no second line.
      const second = acquireDataDirLease(tempDataDir());
      expect(second.release()).toBe(true);
      expect(warnings.lines()).toHaveLength(1);

      expect(lease.release()).toBe(true);
      // The directory is free again, and the same reason is not said again.
      const after = acquireDataDirLease(dir);
      expect(after.ownerPid).toBe(process.pid);
      expect(after.release()).toBe(true);
      expect(warnings.lines()).toHaveLength(1);
    } finally {
      warnings.restore();
    }
  });

  it("says once when the lock file belongs to another account, without naming the account or the folder", (t) => {
    // A lock file readable but not writable (mode 0400): SQLite cannot open
    // it for its transaction. Only a user other than this one can force that
    // state: the file owner and the root may write any mode, so this test is
    // skipped where the runner is the owner or root.
    const dir = tempDataDir();
    const lockPath = join(dir, "openmausbot-server.lease.lock");
    writeFileSync(lockPath, "", { mode: 0o600 });
    chmodSync(lockPath, 0o400);
    const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync;
    const locked = (() => {
      if (typeof DatabaseSync !== "function") return false;
      try {
        const probe = new DatabaseSync(lockPath);
        probe.exec("BEGIN EXCLUSIVE");
        probe.close();
        return false;
      } catch {
        return true;
      }
    })();
    if (!locked) return t.skip("this user can write the lock file at mode 0400");
    const warnings = watchConsoleWarnings();
    try {
      const lease = acquireDataDirLease(dir);
      expect(lease.ownerPid).toBe(process.pid);
      const lines = warnings.lines();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^\[data-dir-lease\] Sagax runs without its directory lock \(.+\); the data-directory lease record alone decides who holds the directory\.$/);
      expect(lines[0]).not.toContain(dir);
      expect(lease.release()).toBe(true);
    } finally {
      warnings.restore();
      chmodSync(lockPath, 0o600);
    }
  });
});

function watchConsoleWarnings() {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const lines = () => warn.mock.calls.map((call: unknown[]) => call.map(String).join(" "));
  return { lines, restore: () => warn.mockRestore() };
}
