import { statSync } from "node:fs";
import { expect, it } from "vitest";
import { exactFileStat, sameFileVersion } from "./exact-file-stat.ts";

it("keeps neighboring device and inode IDs distinct through JSON", () => {
  const stat = statSync(import.meta.filename, { bigint: true });
  const id = 2n ** 53n + 4n;
  const snapshot = (dev: bigint, ino: bigint) =>
    JSON.parse(JSON.stringify(exactFileStat(Object.assign(stat, { dev, ino }))));
  expect(sameFileVersion(snapshot(id, id), snapshot(id, id + 1n))).toBe(false);
  expect(sameFileVersion(snapshot(id, id), snapshot(id + 1n, id))).toBe(false);
  expect(sameFileVersion(snapshot(id, id), snapshot(id, id))).toBe(true);
});

it("converts fractional milliseconds like node:fs without rounding epoch nanoseconds first", () => {
  const stat = statSync(import.meta.filename, { bigint: true });
  const time = 1_798_769_325_923_384_156n;
  Object.assign(stat, { mtimeNs: time, ctimeNs: time, atimeNs: time });
  const ms = 1_798_769_325_000 + 923_384_156 / 1e6;
  expect(exactFileStat(stat)).toMatchObject({ mtimeMs: ms, ctimeMs: ms, atimeMs: ms });
});
