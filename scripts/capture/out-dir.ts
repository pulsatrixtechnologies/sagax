// Resolve a capture output directory outside the product-branch root.
// Explicit argv/path wins, then SAGAX_CAPTURE_OUT, then os.tmpdir()/sagax-captures.
// Refuses any path under the repo root that starts with captures* (M-20261128-208).
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));

/** True when `outDir` resolves under the repo root as `captures` or `captures-*`. */
export function isRepoRootCapturesPath(outDir: string, root: string = repoRoot): boolean {
  const resolved = resolve(outDir);
  const rel = relative(resolve(root), resolved);
  if (!rel || rel === "" || rel.startsWith(`..${sep}`) || rel === "..") return false;
  const top = rel.split(sep)[0] ?? "";
  return top.startsWith("captures");
}

/** Throw when a capture outDir would recreate a root captures* folder. */
export function assertNotRepoRootCaptures(outDir: string, root: string = repoRoot): void {
  if (!isRepoRootCapturesPath(outDir, root)) return;
  throw new Error(
    `Capture outDir must not land under the repo root as captures*: ${resolve(outDir)}. ` +
      "Put durable proofs on pr-assets/shared (path captures/) or in an agent artifacts folder outside the repo.",
  );
}

/**
 * Resolve the directory where a capture script writes its images.
 * @param explicit argv path when the caller passed one
 * @param envValue process.env.SAGAX_CAPTURE_OUT (or a test override)
 */
export function resolveCaptureOutDir(
  explicit?: string | null,
  envValue: string | null | undefined = process.env.SAGAX_CAPTURE_OUT,
): string {
  const chosen =
    (explicit && explicit.trim()) ||
    (envValue && envValue.trim()) ||
    join(tmpdir(), "sagax-captures");
  const resolved = resolve(chosen);
  assertNotRepoRootCaptures(resolved);
  return resolved;
}
