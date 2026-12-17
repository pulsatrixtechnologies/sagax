// Where a project's conversations live (option 3 of the personalization,
// off by default): one pure reading of facts that already exist on the
// wire, no new field and no server change. The conversation pin wins over
// the bot's Works on, over Auto; the thread's folder wins over the bot's.
// A computer is named by the person's own label, then its device name,
// and never by its id (the id may only reach a tooltip or Copy).

import type { ProjectSummary, ProjectSummaryPlace } from "./projects";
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
  /** For a place on a named computer: false when this device cannot
   * place it (the bridge does not know the id), so the row says "un
   * autre de tes ordinateurs", never the id. */
  deviceKnown?: boolean;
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
  /** What the folder of this conversation carries (M-20261216-012): a
   * chosen place and a folder of its own. Absent: an ordinary folder. */
  project?: Partial<Pick<ProjectSummary, "place" | "updatedAt">> | null;
}

/** The kind a project's chosen place reads as, null for Auto (the bot
 * answers). The wire's "this_computer" reads as "local" and its
 * "local_vm" as the one VM kind the rest of the app already uses. */
function projectPlaceKind(where: ProjectSummaryPlace["where"]): ProjectPlaceKind | null {
  switch (where) {
    case "auto": return null;
    case "this_computer": return "local";
    case "local_vm": return "vm";
    case "cloud": return "cloud";
    case "browser": return "browser";
  }
}

/** One conversation's place: the project's chosen place first (the order
 * the person gave for its conversations, plan section 6), then the
 * conversation's own pin, then the bot's Works on, then Auto. A project on
 * a machine this device cannot place keeps its kind, unnamed and with
 * deviceKnown false, so the row says "un autre de tes ordinateurs". */
export function projectPlace(thread: ProjectThreadLike, bot: ProjectBotLike, context: ProjectPlaceContext): ProjectPlace {
  // A bot that runs on another person's computer shows "elsewhere": no
  // name, no path, never the other machine's id (members never see each
  // other's endpoints or desktops).
  if (bot.host?.kind === "machine" && bot.host.userId !== context.userId) {
    return { kind: "elsewhere", name: null, known: false, folder: null };
  }
  // The folder stays a label: the thread's pinned folder first (null is
  // the private workspace), then the project's folder, then the bot's.
  const folder = thread.cwd === undefined ? bot.project?.place?.folder ?? bot.cwd ?? null : thread.cwd;
  // The conversation's own pin, and the project's chosen place except
  // Auto and an unknown machine, which fall through to the bot.
  const place = bot.project?.place;
  const chosen: ProjectPlaceKind | null = place ? projectPlaceKind(place.where) : null;
  if (chosen) {
    if (chosen === "local") {
      // A project's machine: the bridge's id when it names this one,
      // else the person's label for the project's machine (never an
      // id); an unknown one still names by the label, deviceKnown false.
      const onThisOne = place?.device != null && place.device === context.currentDesktopId;
      const id = onThisOne ? context.currentDesktopId : null;
      const name = (id ? context.placeLabels[`desktop:${id}`]?.trim() : undefined)
        || (id ? context.desktops.find((desktop) => desktop.id === id)?.name.trim() : undefined)
        || (place?.device ? context.placeLabels[`desktop:${place.device}`]?.trim() : undefined)
        || null;
      return { kind: chosen, name, known: name !== null, folder, deviceKnown: onThisOne };
    }
    return { kind: chosen, name: null, known: true, folder };
  }
  // The bot's answer. A project that chose Auto means its conversations
  // start on Auto whatever the bot's Works on says (the bot may still
  // change place per task); without a project, the pin, then the Works
  // on, then Auto (effectivePlace reads a saved Off as Auto).
  const placed = place?.where === "auto" ? "auto"
    : effectivePlace({ computer: bot.computer ?? undefined }, { surface: thread.surface ?? undefined });
  const botKind = placed === "off" ? "auto" : placed;
  if (botKind === "auto") return { kind: "auto", name: null, known: false, folder };
  if (botKind !== "local") return { kind: botKind, name: null, known: true, folder };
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