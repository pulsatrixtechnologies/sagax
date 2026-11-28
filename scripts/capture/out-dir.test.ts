import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import {
  assertNotRepoRootCaptures,
  isRepoRootCapturesPath,
  resolveCaptureOutDir,
} from "./out-dir.ts";

const root = resolve(import.meta.dirname, "..", "..");

describe("capture out-dir (#5615)", () => {
  it("defaults to tmpdir/sagax-captures when argv and env are empty", () => {
    expect(resolveCaptureOutDir(undefined, "")).toBe(join(tmpdir(), "sagax-captures"));
    expect(resolveCaptureOutDir("  ", null)).toBe(join(tmpdir(), "sagax-captures"));
  });

  it("prefers an explicit path, then the env value", () => {
    const explicit = join(tmpdir(), "sagax-explicit");
    const fromEnv = join(tmpdir(), "sagax-from-env");
    expect(resolveCaptureOutDir(explicit, fromEnv)).toBe(resolve(explicit));
    expect(resolveCaptureOutDir(undefined, fromEnv)).toBe(resolve(fromEnv));
  });

  it("refuses repo-root captures and captures-* paths", () => {
    expect(isRepoRootCapturesPath(join(root, "captures"), root)).toBe(true);
    expect(isRepoRootCapturesPath(join(root, "captures-foo", "x"), root)).toBe(true);
    expect(isRepoRootCapturesPath(join(root, "docs", "screenshots"), root)).toBe(false);
    expect(isRepoRootCapturesPath(join(tmpdir(), "sagax-captures"), root)).toBe(false);
    expect(() => assertNotRepoRootCaptures(join(root, "captures"), root)).toThrow(
      /pr-assets\/shared/,
    );
    expect(() => resolveCaptureOutDir(join(root, "captures"), "")).toThrow(/pr-assets\/shared/);
  });
});
