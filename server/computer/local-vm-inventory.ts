import {
  containerComputerExists,
  perBotLocalVmTarget,
  poolLocalVmTarget,
  type ContainerComputerStatus,
  type LocalVmTarget,
  type Runtime,
} from "./container-computer.ts";
import { desktopSharedFolder } from "./desktop-shared-folder.ts";
import { desktopExists } from "./local-vm-target.ts";

export type LocalVmDestination = "auto" | "cloud" | "vm" | "local" | "browser" | "off";

export interface LocalVmInventoryBot {
  id: string;
  name: string;
  computer?: Exclude<LocalVmDestination, "auto">;
}

export interface ExistingPerBotLocalVm {
  bot: LocalVmInventoryBot;
  target: LocalVmTarget;
}

export interface LocalVmInventoryEntry {
  botId: string;
  name: string;
  destination: LocalVmDestination;
  /** missing: only the folder saved for the desktop remains (#9879). */
  container: "running" | "stopped" | "missing" | "unknown";
  managed: boolean;
  ready: boolean;
  problem: string | null;
  inUse: boolean;
  /** The one host path here: the folder the person chose for this desktop. */
  sharedFolder: string | null;
  sharedMount?: { guest: string; access: "read" | "edit" };
}

/** Idle cleanup is destructive. An exact derived name alone is not ownership:
 * a pre-existing container must also carry Sagax's verified labels. */
export function shouldArmLocalVmIdle(
  status: Pick<ContainerComputerStatus, "container" | "managed"> | null,
): boolean {
  return status?.container === "running" && status.managed;
}

/** Discover only exact, bot-derived container identities. Bot destination is
 * deliberately irrelevant: an existing VM must stay visible after its bot is
 * moved to Cloud, Browser, This computer, Auto, or Off. */
export async function discoverExistingPerBotLocalVms(
  bots: LocalVmInventoryBot[],
  runtime: Runtime,
  exists: (
    runtime: Runtime,
    target: LocalVmTarget,
  ) => Promise<boolean> = containerComputerExists,
): Promise<ExistingPerBotLocalVm[]> {
  const candidates = [...new Map(bots.map((bot) => {
    const target = perBotLocalVmTarget(bot.id);
    return [target.key, { bot, target }] as const;
  })).values()];
  const existing = await Promise.all(
    candidates.map(({ target }) => exists(runtime, target)),
  );
  return candidates.filter((_, index) => existing[index]);
}

/** The desktops the settings page lists: those that exist, then each bot
 * whose saved folder has no desktop now, so the person still sees it and can
 * stop sharing it (#9879). */
export function withSavedFolders(bots: LocalVmInventoryBot[], existing: ExistingPerBotLocalVm[]): ExistingPerBotLocalVm[] {
  const listed = new Set(existing.map(({ target }) => target.key));
  return [...existing, ...bots.map((bot) => ({ bot, target: perBotLocalVmTarget(bot.id) }))
    .filter(({ target }) => !listed.has(target.key) && desktopSharedFolder(target.key) !== null)];
}

/** Discover the pool-mode seats that actually have containers (issue #1654).
 * Same exactness rule as the per-bot walk above: a derived name alone is not
 * ownership, so a pre-existing container must also carry this target's
 * verified labels. */
export async function discoverExistingPoolLocalVms(
  seatCount: number,
  runtime: Runtime,
  exists: (
    runtime: Runtime,
    target: LocalVmTarget,
  ) => Promise<boolean> = containerComputerExists,
): Promise<LocalVmTarget[]> {
  const seats = Math.max(1, Math.floor(seatCount));
  const targets = Array.from({ length: seats }, (_, seat) => poolLocalVmTarget(seat));
  const existing = await Promise.all(targets.map((target) => exists(runtime, target)));
  return targets.filter((_, index) => existing[index]);
}

/** The public inventory is an explicit allow-list. In particular, it cannot
 * leak viewer passwords/URLs, host workspace paths, runtime commands, or
 * target hashes from the full Local VM status object. */
export function localVmInventoryEntry(
  bot: LocalVmInventoryBot,
  status: ContainerComputerStatus,
  inUse: boolean,
): LocalVmInventoryEntry | null {
  if (status.container === "missing" && !status.shared_folder) return null;
  return {
    botId: bot.id,
    name: bot.name,
    destination: bot.computer ?? "auto",
    container: status.container,
    managed: status.managed || !desktopExists(status),
    ready: status.ready,
    problem: status.problem,
    inUse,
    sharedFolder: status.shared_folder ?? null,
    ...(status.shared_folders?.[0] ? { sharedMount: {
      guest: status.shared_folders[0].guest, access: status.shared_folders[0].access,
    } } : {}),
  };
}
