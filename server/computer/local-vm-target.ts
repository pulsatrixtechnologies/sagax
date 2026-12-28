export interface LocalVmTarget {
  /** Stable, non-secret identity used for leases and caches. */
  key: string;
  containerName: string;
  workspaceDir: string;
  /** The historical shared target keeps 6080 for compatibility. Per-bot
   * targets let the runtime allocate a distinct ephemeral loopback port. */
  viewerPort: number | null;
  label: string;
  /** Set only for one bot's own desk. Shared and pool desks have none. */
  botId?: string;
}

export const RUNTIMES = ["docker", "podman", "container"] as const;
export type Runtime = (typeof RUNTIMES)[number];
export type LifecycleAction = "pull" | "run" | "start" | "stop" | "remove";

export type FolderAccess = "read" | "edit";
export type DesktopFolder = { folder: string; access: FolderAccess; guest: string; identity?: string };

/** Whether an engine showed this desktop. "unknown" is neither: no engine is
 * installed or running, or it did not answer. */
export const desktopExists = (status: { container: ContainerComputerStatus["container"] }) =>
  status.container === "running" || status.container === "stopped";

export interface ContainerComputerStatus {
  platform: NodeJS.Platform;
  runtime: Runtime | null;
  available: Runtime[];
  daemonUp: boolean;
  image: boolean;
  imageMatches: boolean;
  managed: boolean;
  container: "running" | "stopped" | "missing" | "unknown";
  network: "loopback" | "unsafe" | "unknown";
  security: "hardened" | "unsafe" | "unknown";
  persistence: "durable" | "unsafe" | "unknown";
  desktopReady: boolean;
  desktop_error: string | null;
  /** Runtime timestamp used to match an idle-stop record, never an inferred cause. */
  stopped_at?: string | null;
  /** The running desktop's boot (local-vm-boot.ts). */
  started_at?: string | null;
  /** A stopped desktop whose only problem is that it is stopped. */
  resumable: boolean;
  create_supported: boolean;
  ready: boolean;
  problem: string | null;
  image_ref: string;
  image_id: string | null;
  base_image_ref: string;
  driver_version: string;
  container_name: string;
  target_key: string;
  workspace_path: string;
  workspace_guest_path: string;
  /** The folders shared with this desktop and their individual permissions. */
  shared_folders?: DesktopFolder[];
  /** The change to send again: a withdrawal not confirmed yet, or an edit share
   * the person must choose again. `engines`: those that still have to say this
   * desktop is gone, when none of them shows it. */
  shared_folder_retry?: { folder: string; change: FolderAccess | "remove"; engines?: Runtime[] } | null;
  /** After a look in every engine: those that may still hold the desktop and
   * did not say, even when another one shows it. */
  unanswered?: Runtime[];
  shared_folder: string | null;
  shared_folder_guest_path: string;
  viewer_port: number | null;
  viewer_url: string;
}
