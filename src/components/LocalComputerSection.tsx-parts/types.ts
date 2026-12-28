/** Shared types for LocalComputerSection and its parts. */

/** The automatic Local VM care's state, as the desktop app's own server
 * reports it (a mirror of server/computer/local-vm-auto.ts's LocalVmAutoSnapshot). */
export interface LocalVmAutoState {
  phase: "idle" | "checking" | "starting" | "running" | "stopped" | "waiting" | "problem";
  step: "runtime" | "image" | "container" | "start" | null;
  problem: "no_runtime" | "runtime_stopped" | "foreign" | "unsupported" | "image_failed" | "start_failed" | null;
  detail: string | null;
  attempts: number;
  nextRetryAt: number | null;
  stoppedByPerson: boolean;
}

export type Action = "pull" | "run" | "start" | "stop" | "remove" | "recreate";

export interface Status {
  platform: string;
  runtime: string | null;
  available: string[];
  daemonUp: boolean;
  image: boolean;
  imageMatches: boolean;
  managed: boolean;
  container: "running" | "stopped" | "missing" | "unknown";
  network: "loopback" | "unsafe" | "unknown";
  security: "hardened" | "unsafe" | "unknown";
  persistence: "durable" | "unsafe" | "unknown";
  desktopReady: boolean;
  ready: boolean;
  problem: string | null;
  image_ref: string;
  base_image_ref: string;
  driver_version: string;
  container_name: string;
  workspace_path: string;
  workspace_guest_path: string;
  /** The folder of this computer this desktop reads, or null. */
  shared_folders?: { folder: string; access: "read" | "edit"; guest: string }[];
  /** A folder change to send again: a withdrawal not confirmed yet, or an edit share to choose again.
   * `engines`: the container engines that still have to say the desktop is gone. */
  shared_folder_retry?: { folder: string; change: "read" | "edit" | "remove"; engines?: string[] } | null;
  shared_folder?: string | null;
  shared_folder_guest_path?: string;
  idle_timeout_ms: number;
  stop_reason?: "idle" | null;
  mode: "shared" | "per-bot" | "pool";
  /** An organization server: one environment per person, no VM per bot. */
  organization?: boolean;
  max_instances: number;
  /** The automatic care's state (null on an organization or self-hosted
   * server, where nothing starts the Local VM by itself). */
  auto: LocalVmAutoState | null;
  commands: {
    install: string | null;
    runtimeStart: string | null;
    pull: string | null;
    run: string | null;
    start: string | null;
    stop: string | null;
    remove: string | null;
  };
}

export interface LocalVmInventoryInstance {
  botId: string;
  name: string;
  destination: "auto" | "cloud" | "vm" | "local" | "browser" | "off";
  /** missing: only its saved shared folder remains. */
  container: "running" | "stopped" | "missing" | "unknown";
  ready: boolean;
  managed: boolean;
  problem: string | null;
  inUse: boolean;
  sharedMount?: { guest: string; access: "read" | "edit" };
  sharedFolder?: string | null;
}

export interface LocalVmInventoryPayload {
  instances: LocalVmInventoryInstance[];
  maxInstances: number;
  available: boolean;
  problem: string | null;
}

export interface CloudComputerInventoryInstance {
  boxId: string;
  name: string;
  state: string;
  ownerBotId: string | null;
  ownerName: string | null;
  orphaned: boolean;
  inUse: boolean;
}

export interface CloudComputerInventoryPayload {
  configured: boolean;
  available: boolean;
  problem: string | null;
  instances: CloudComputerInventoryInstance[];
}

export type CloudAction = "sleep" | "delete";
export type PendingCloudAction = { boxId: string; action: CloudAction } | null;
export type CloudPostActionOverride = "deleted" | "deleting" | "sleeping";
export type CloudPostActionOverrides = Record<string, CloudPostActionOverride>;

export interface VpsComputerInventoryInstance {
  name: string;
  state: "created" | "restarting" | "running" | "removing" | "paused" | "exited" | "dead" | "unknown";
  ownerBotId: string | null;
  ownerName: string | null;
  orphaned: boolean;
  inUse: boolean;
}

export interface VpsComputerInventoryPayload {
  configured: boolean;
  available: boolean;
  sshAlias: string | null;
  problem: string | null;
  instances: VpsComputerInventoryInstance[];
}

export type ComputerInventoryRequest = "status" | "local-vms" | "cloud" | "vps";
export type ComputerApiRequest = [url: string, init: RequestInit];
export interface ComputerActionPlan {
  confirmation: string | null;
  request: ComputerApiRequest;
}

/** The badge's colour is decided by the kind, never by the label: a
 * translated label would silently stop matching `=== "Running"`. */
export type ComputerStateKind =
  | "unmanaged"
  | "in-use"
  | "not-created"
  | "stopped"
  | "running"
  | "attention"
  | "sleeping"
  | "going-to-sleep"
  | "starting"
  | "restarting"
  | "removing"
  | "paused";
