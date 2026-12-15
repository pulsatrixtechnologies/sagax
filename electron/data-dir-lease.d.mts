export interface DataDirLease {
  readonly ownerPid: number;
  readonly delegated: boolean;
  release(): boolean;
}

export interface OwnedDataDirLease extends DataDirLease {
  readonly delegated: false;
  utilityServerLeaseEnvironment(): Readonly<Record<string, string>>;
}

export interface DelegatedDataDirLease extends DataDirLease {
  readonly delegated: true;
}

export declare class DataDirLeaseError extends Error {
  override readonly name: "DataDirLeaseError";
}

export declare function acquireDataDirLease(
  dataDir: string,
  options?: { legacyDataDir?: string },
): OwnedDataDirLease;

export declare function acquireDataDirLeaseForProcess(
  dataDir: string,
  environment?: NodeJS.ProcessEnv | Record<string, string | undefined>,
): OwnedDataDirLease | DelegatedDataDirLease;

export declare function dataDirLeaseIsActive(dataDir: string): boolean;

/** Tests only: stand in for Linux /proc identity reads. Pass null to restore. */
export declare function setProcessIdentityProbesForTesting(
  probes: { pidNamespace?: () => string | null; processStart?: (pid: number) => number | null } | null,
): void;

/**
 * Tests only: stand in for a filesystem's lock answer. `canLock` answers for
 * the filesystem under a lock file: `false` when its locks do not work (the
 * error ENOTSUP, as some network shares answer), `true` when they do, and
 * anything else, an error without a code included, leaves the filesystem
 * un told. Pass null to restore.
 */
export declare function setFilesystemLockProbesForTesting(
  probes: { canLock?: () => boolean | undefined } | null,
): void;
