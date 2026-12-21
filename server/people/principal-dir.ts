import { join } from "node:path";

const PRINCIPAL_ID = /^[A-Za-z0-9_.:-]{1,120}$/;

/** Thrown when a principal id cannot name a folder (traversal, bad
 * characters). Leaf error type (#9276): callers of principalDir do not need
 * the store error classes of person-connections or the credential vault. */
export class PrincipalDirError extends Error {
  readonly code = "invalid_person";
  readonly status = 400;
}

/** The folder of one person's own files (engine logins live there too).
 * Leaf module (#9276): the credential vault and person-connections share
 * this one rule instead of duplicating it, and importing it creates no
 * value cycle because nothing is imported here but node:path. */
export function principalDir(dataDir: string, principalId: string): string {
  if (!PRINCIPAL_ID.test(principalId) || principalId === "." || principalId === "..") throw new PrincipalDirError("invalid person");
  return join(dataDir, "principals", principalId);
}