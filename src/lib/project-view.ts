// The Projects personalization on the client (M-20261216-012, D-20261216-040):
// its switch, where each project lives in words (the grey line,
// D-20261216-037), and the calls of a project's page. Which projects is
// src/lib/projects.ts and where they live src/lib/project-place.ts: this
// file only words them for the screens and holds the page's requests.
import { useMemo } from "react";

import type { BotProject } from "../../shared/wire";
import { api, ApiError, type Action, type Bot, type BotAnnouncement } from "@/state/store";
import { myDevices, useDesktopBridgeStatus, type DesktopBridgeStatus } from "./desktop-bridge";
import { t } from "./i18n";
import { personalizeEntry } from "./personalize-preferences";
import type { EffectivePlace } from "./place";
import { usePlaceLabels } from "./place-labels";
import { readableError } from "./plain-error";
import { projectPlace, type ProjectPlaceContext } from "./project-place";
import type { ProjectFolder, ProjectSummaryPlace } from "./projects";
import { shortPath } from "./short-path";

/** The switch (Settings > Appearance > Sidebar > Projects), off by default. */
export const projectsSwitch = personalizeEntry("projects").choice;

export function useProjectsOn(): boolean {
  return projectsSwitch.use() === "on";
}

/** The reading context of project-place.ts for this person: a project names
 * its computer by its key (the server's device rows), so the keys stand for
 * the ids, and each computer is named by the person's label, else its own
 * name. Never an id on screen. */
export function projectPlaceContext(status: DesktopBridgeStatus | null, labels: Record<string, string>, userId: string): ProjectPlaceContext {
  const computers = myDevices(status).filter((device) => device.kind === "computer");
  const placeLabels: Record<string, string> = { ...labels };
  for (const device of computers) {
    const own = device.desktopId ? labels[`desktop:${device.desktopId}`]?.trim() : undefined;
    placeLabels[`desktop:${device.key}`] = own || device.name;
  }
  return {
    userId,
    placeLabels,
    desktops: computers.map((device) => ({ id: device.key, name: device.name })),
    currentDesktopId: computers.find((device) => device.current)?.key ?? null,
  };
}

export function useProjectPlaceContext(userId: string): ProjectPlaceContext {
  const status = useDesktopBridgeStatus();
  const labels = usePlaceLabels();
  return useMemo(() => projectPlaceContext(status, labels, userId), [status, labels, userId]);
}

/** The words of a project's place line: its icon, the short line and the
 * whole of it for the tooltip. */
export interface ProjectPlaceWords {
  icon: EffectivePlace;
  /** Place without the folder, for rows that also show a count. */
  placeOnly?: string;
  label: string;
  title: string;
}

type PlaceBot = Pick<Bot, "computer" | "cwd" | "host">;

/** "This computer · ~/projets/nimbus", "Ada's Mac · ~/…", "In the cloud",
 * "Local VM", "Auto · the bot picks": the project's own place first, its
 * own folder only (the bot's folder is the bot's line, not the project's). */
export function projectPlaceWords(folder: ProjectFolder, bot: PlaceBot, context: ProjectPlaceContext, home?: string): ProjectPlaceWords {
  const chosen = folder.project?.place;
  const place = projectPlace({}, { computer: bot.computer ?? null, cwd: bot.cwd, host: bot.host, project: folder.project ?? null }, context);
  const path = chosen?.folder ?? null;
  const short = path ? shortPath(path, home) : null;
  const withPath = (label: string, full = label) => ({ placeOnly: label, label: short ? `${label} · ${short}` : label, title: path ? `${full} · ${path}` : full });
  if (!chosen || chosen.where === "auto") {
    const label = t("projects.place.auto");
    return { icon: "auto", label, title: label };
  }
  if (place.kind === "cloud") return { icon: "cloud", ...withPath(t("projects.place.cloud")) };
  if (place.kind === "vm") return { icon: "vm", ...withPath(t("place.vm")) };
  if (place.kind === "local") {
    // This computer: the bridge says it is this one, or a solo server (no device: the server is the computer)
    const here = place.deviceKnown === true || (chosen.where === "this_computer" && !chosen.device);
    const name = here ? t("place.local") : place.name ?? t("projects.place.otherComputer");
    return { icon: "local", ...withPath(name, here && place.name ? `${name} (${place.name})` : name) };
  }
  if (place.kind === "browser") return { icon: "browser", ...withPath(t("place.browser")) };
  const label = t("projects.place.elsewhere");
  return { icon: "auto", label, title: label };
}

/** The place a project keeps, as the New project window and Change send it. */
export interface ProjectPlaceChoice {
  where: "auto" | "cloud" | "this_computer" | "local_vm";
  device?: string;
  folder?: string;
}

/** The wire's place for a choice: Auto keeps { where: "auto" } (a project
 * made with Auto stays a project), a blank folder is no folder. */
export function placeForWire(choice: ProjectPlaceChoice): ProjectSummaryPlace {
  if (choice.where === "auto") return { where: "auto" };
  const folder = choice.folder?.trim();
  return { where: choice.where, ...(choice.device ? { device: choice.device } : {}), ...(folder ? { folder } : {}) };
}

/** What a project's page reads: its instructions and files. */
export interface ProjectContent {
  instructions: { text: string; bytes: number; lines: number; maxBytes: number; maxLines: number; over: boolean };
  files: Array<{ name: string; path: string; bytes: number; modifiedAt: number }>;
  fileMaxBytes: number;
}

const projectPath = (botId: string, projectId: string) => `/api/bots/${encodeURIComponent(botId)}/projects/${encodeURIComponent(projectId)}`;

export function loadProjectContent(botId: string, projectId: string): Promise<ProjectContent> {
  return api<ProjectContent>(`${projectPath(botId, projectId)}/content`);
}

type ProjectAnswer = { bot?: BotAnnouncement; project?: BotProject };

/** Saves the instructions; the answer's bot refreshes every screen. */
export async function saveProjectInstructions(dispatch: (action: Action) => void, botId: string, projectId: string, text: string): Promise<ProjectContent["instructions"]> {
  const answer = await api<ProjectAnswer & { instructions: ProjectContent["instructions"] }>(`${projectPath(botId, projectId)}/instructions`, { method: "PUT", body: JSON.stringify({ text }) });
  if (answer.bot) dispatch({ type: "botPatched", bot: answer.bot });
  return answer.instructions;
}

/** Adds one file (raw bytes, like the bot's Files upload). */
export async function addProjectFile(dispatch: (action: Action) => void, botId: string, projectId: string, file: File): Promise<void> {
  const response = await fetch(`${projectPath(botId, projectId)}/files?name=${encodeURIComponent(file.name)}`, {
    method: "POST", credentials: "same-origin", headers: { "content-type": "application/octet-stream" }, body: file,
  });
  const answer = await response.json().catch(() => ({})) as ProjectAnswer & { error?: string };
  if (!response.ok) throw new ApiError(readableError(answer.error ?? `${response.status}`), response.status);
  if (answer.bot) dispatch({ type: "botPatched", bot: answer.bot });
}

export async function removeProjectFile(dispatch: (action: Action) => void, botId: string, projectId: string, name: string): Promise<void> {
  const answer = await api<ProjectAnswer>(`${projectPath(botId, projectId)}/files?name=${encodeURIComponent(name)}`, { method: "DELETE" });
  if (answer.bot) dispatch({ type: "botPatched", bot: answer.bot });
}

/** A file of the project, as the bot's Files download serves it. */
export function projectFileUrl(botId: string, path: string): string {
  return `/api/bots/${encodeURIComponent(botId)}/workspace/download?path=${encodeURIComponent(path)}`;
}

/** Starts a conversation in the project (D-20261216-058 B): its own thread,
 * never a topic of the bot's one conversation, with the first message, then
 * opens it. */
export async function startProjectConversation(dispatch: (action: Action) => void, bot: Pick<Bot, "id">, projectId: string, text: string): Promise<string> {
  const title = text.replace(/\s+/g, " ").trim().slice(0, 80);
  const answer = await api<{ bot?: BotAnnouncement; task?: { threadId: string } }>(`/api/bots/${encodeURIComponent(bot.id)}/tasks`, {
    method: "POST", body: JSON.stringify({ projectId, title, stream: false }),
  });
  if (answer.bot) dispatch({ type: "botPatched", bot: answer.bot });
  const threadId = answer.task?.threadId;
  if (!threadId) throw new Error(t("projects.startFailed"));
  dispatch({ type: "send", botId: bot.id, threadId, text, typed: true });
  openProjectConversation(dispatch, bot.id, threadId);
  return threadId;
}

/** Opens one of a project's conversations in the main column, beside the
 * bot's one conversation (D-20261216-058 B): the bot is selected and the
 * thread switched to, never a topic of the stream. */
export function openProjectConversation(dispatch: (action: Action) => void, botId: string, threadId: string): void {
  dispatch({ type: "select", id: botId });
  dispatch({ type: "switchTask", botId, threadId });
  dispatch({ type: "freshTopic", botId, threadId: null });
}

/** The project a thread belongs to, when its folder carries one. */
export function threadProject(bot: Pick<Bot, "projects" | "tasks">, threadId: string | undefined): ProjectFolder | undefined {
  const projectId = threadId ? bot.tasks?.find((task) => task.threadId === threadId)?.projectId : undefined;
  const folder = projectId ? (bot.projects as ProjectFolder[] | undefined)?.find((entry) => entry.id === projectId) : undefined;
  return folder?.project ? folder : undefined;
}

