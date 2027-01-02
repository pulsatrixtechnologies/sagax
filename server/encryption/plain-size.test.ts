import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { plainSizeFor } from "./content-at-rest.ts";

// Two file ids that become the same Number on a listing.
const file = vi.hoisted(() => ({ path: "", ino: 2n ** 53n, fd: -1, opens: 0 }));
vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    openSync(path: string, flags: string, mode?: number) {
      const fd = fs.openSync(path, flags, mode);
      if (path === file.path) {
        file.fd = fd;
        file.opens++;
      }
      return fd;
    },
    fstatSync(fd: number, options?: { bigint?: boolean }) {
      const stat = fs.fstatSync(fd, options);
      if (fd === file.fd) stat.ino = options?.bigint ? file.ino : Number(file.ino);
      return stat;
    },
    statSync(path: string, options?: { bigint?: boolean }) {
      const stat = fs.statSync(path, options);
      if (stat && path === file.path) stat.ino = options?.bigint ? file.ino : Number(file.ino);
      return stat;
    },
  };
});

it("reuses a listed size only for the same exact file id above the safe integer limit", () => {
  const dir = mkdtempSync(join(tmpdir(), "listed-size-"));
  try {
    const path = join(dir, "sample");
    writeFileSync(path, "sample");
    file.path = path;
    const listing = statSync(path);
    expect(plainSizeFor(path, listing)).toBe(6);
    expect(plainSizeFor(path, listing)).toBe(6);
    expect(file.opens).toBe(1);
    file.ino++;
    expect(statSync(path).ino).toBe(listing.ino);
    expect(plainSizeFor(path, listing)).toBe(6);
    expect(file.opens).toBe(2);
  } finally {
    file.fd = -1;
    rmSync(dir, { recursive: true, force: true });
  }
});
