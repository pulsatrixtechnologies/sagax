// Where a project's conversations live (option 3 of the personalization,
// off by default): one pure reading of facts that already exist on the
// wire, no new field and no server change. The conversation pin wins over
// the bot's Works on, over Auto; the thread's folder wins over the bot's.
// A computer is named by the person's own label, then its device name,
// and never by its id (the id may only reach a tooltip or Copy).

import { effectivePlace } from "./place";

/** What a folder's conversations read as, in data only: the wording
 * belongs to the sidebar row (placeLabelKey reads the same places). */
export type ProjectPlaceKind = "cloud" | "vm" | "local" | "browser" | "auto" | "elsewhere";

export interface ProjectPlace {
  kind: ProjectPlaceKind;
  /** The person's name for the computer, null when this device does not
   * know it, when the desktop bridge has not answered, or when the place
   * is not a named computer. Never an id. */
  name: string | null;
  /** False while the computer behind the place is unresolved (an
   * "auto"/"elsewhere" place, or a local one with no name yet). */
  known: boolean;
  /** The folder this conversation runs in: the thread's pinned folder,
   * else the bot's; null for the bot's private workspace. */
  folder: string | null;
}

export interface ProjectPlaceContext {
  /** The signed-in person's id, to tell their machine from another's. */
  userId: string;
  /** The person's names for their places (shared/place-labels). */
  placeLabels: Record<string, string>;
  /** The computers this app knows (the desktop bridge), by id. */
  desktops: Array<{ id: string; name: string }>;
  /** The computer the bridge says is this one; null before it answered. */
  currentDesktopId: string | null;
}

export interface ProjectThreadLike {
  projectId?: string | null;
  surface?: "cloud" | "vm" | "local" | "browser";
  cwd?: string | null;
}

export interface ProjectBotLike {
  computer?: "cloud" | "vm" | "local" | "browser" | "off" | null;
  cwd?: string;
  host?: { kind: "fleet" } | { kind: "machine"; userId: string; deviceId: string };
}

/** One conversation's place, read from the pin, then the bot, then Auto. */
export function projectPlace(thread: ProjectThreadLike, bot: ProjectBotLike, context: ProjectPlaceContext): ProjectPlace {
  // A bot that runs on another person's computer shows "elsewhere": no
  // name, no path, never the other machine's id (members never see each
  // other's endpoints or desktops).
  if (bot.host?.kind === "machine" && bot.host.userId !== context.userId) {
    return { kind: "elsewhere", name: null, known: false, folder: null };
  }
  // effectivePlace already reads a saved Off as Auto; the type keeps "off".
  const placed = effectivePlace({ computer: bot.computer ?? undefined }, { surface: thread.surface ?? undefined });
  const kind = placed === "off" ? "auto" : placed;
  // The folder stays a label: the thread's pinned folder first (null is
  // the private workspace), then the bot's.
  const folder = thread.cwd === undefined ? bot.cwd ?? null : thread.cwd;
  if (kind === "auto") return { kind: "auto", name: null, known: false, folder };
  if (kind !== "local") return { kind, name: null, known: true, folder };
  // Local: name it by the person's label, then the device name; an id
  // never stands in for a name.
  const id = context.currentDesktopId;
  if (!id) return { kind: "local", name: null, known: false, folder };
  const name = context.placeLabels[`desktop:${id}`]?.trim()
    || context.desktops.find((desktop) => desktop.id === id)?.name.trim()
    || null;
  return { kind: "local", name, known: name !== null, folder };
}

/** One folder's conversations live in one place, or in several: the
 * sidebar row shows the count per place in its tooltip. Threads with no
 * folder contribute nothing, so an empty folder produces no entry. */
export interface ProjectFolderPlaces {
  projectId: string;
  places: Array<{ place: ProjectPlace; count: number }>;
  /** True when more than one distinct place, so the row reads "several". */
  several: boolean;
}

export function projectFolderPlaces(
  threads: ProjectThreadLike[],
  botOf: (thread: ProjectThreadLike) => ProjectBotLike,
  context: ProjectPlaceContext,
): ProjectFolderPlaces[] {
  const folders = new Map<string, Map<string, { place: ProjectPlace; count: number }>>();
  for (const thread of threads) {
    const projectId = typeof thread.projectId === "string" ? thread.projectId.trim() : "";
    if (!projectId) continue;
    const place = projectPlace(thread, botOf(thread), context);
    const key = `${place.kind}\u0000${place.name ?? ""}`;
    let places = folders.get(projectId);
    if (!places) { places = new Map(); folders.set(projectId, places); }
    const entry = places.get(key);
    if (entry) entry.count += 1;
    else places.set(key, { place, count: 1 });
  }
  return Array.from(folders, ([projectId, places]) => ({
    projectId,
    places: Array.from(places.values()),
    several: places.size > 1,
  }));
}