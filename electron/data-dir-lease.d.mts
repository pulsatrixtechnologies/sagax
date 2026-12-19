/** The lease record's file name in a data directory; its lock file adds `.lock`. */
export declare const LEASE_NAME: string;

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

/** Close directory-lock connections this process still holds. A refused release keeps its lock; a test that then deletes the directory closes the connection first. */
export declare function closeHeldDirectoryLocks(): void;

/** Tests only: stand in for Linux /proc identity reads. Pass null to restore. */
export declare function setProcessIdentityProbesForTesting(
  probes: { pidNamespace?: () => string | null; processStart?: (pid: number) => number | null } | null,
): void;
