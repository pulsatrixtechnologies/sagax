// Types for the desktop worker loop, for the typechecked world (server tests
// drive the real loop, sagax #6019). The runtime stays the .mjs next door.

/** A model list one of this computer's engines published to the organization. */
export interface MachineWorkerEngine {
  instanceId: string;
  label: string;
  driverKind?: string;
  models: { id: string; label: string }[];
}

/** This computer, as the organization knows it. */
export interface MachineIdentity {
  deviceId: string;
  name: string;
}

export interface MachineWorkerOptions {
  /** Every organization server this computer checks in with. */
  origins: () => string[];
  /** The Sagax server this computer serves locally, which runs the turn. */
  localOrigin: () => string;
  identity: () => MachineIdentity;
  /** A request to an organization server, signed in by the caller. */
  fetchOrg: (url: string, init?: RequestInit) => Promise<Response>;
  /** A request to this computer's own server. */
  fetchLocal: (url: string, init?: RequestInit) => Promise<Response>;
  log?: (line: string) => void;
  /** How long a check-in waits for a turn to arrive. */
  waitMs?: number;
  requestTimeoutMs?: number;
  /** How long the local engine may stay silent before the turn ends. */
  runTimeoutMs?: number;
  /** Overrides the model list read from this computer's server. No list at
   * all counts as a read that could not answer, like a failed request. */
  engines?: () => MachineWorkerEngine[] | null | Promise<MachineWorkerEngine[] | null>;
  now?: () => number;
  random?: () => number;
}

export declare const MACHINE_RUN_TIMEOUT_MS: number;

/** Reads in a row this computer's server may fail to answer before the model
 * list kept from the last good read is dropped and this computer publishes
 * none (sagax #5994). */
export declare const MODEL_LIST_STALE_READS: number;

export interface MachineWorker {
  cycle: () => Promise<void>;
  start(): Promise<void> | undefined;
  stop(): Promise<void>;
}

export declare function createMachineWorker(options: MachineWorkerOptions): MachineWorker;

/** The engines a local instance list publishes; an unreadable list publishes none. */
export declare function publishEngines(instances: unknown): MachineWorkerEngine[];

/** This computer's id and name, read from (or first written to) `file`. */
export declare function readMachineIdentity(file: string, deps?: {
  readFileSync?: (file: string, encoding: "utf8") => string;
  writeFileSync?: (file: string, data: string) => void;
  mkdirSync?: (dir: string, options: { recursive: boolean }) => void;
  hostname?: () => string;
  random?: () => string;
}): MachineIdentity;
