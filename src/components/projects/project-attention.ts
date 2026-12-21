import { createContext } from "react";
import type { Bot } from "@/state/store";
import { projectList } from "@/lib/projects";
import { sidebarBotActivityTasks } from "../SidebarBotActivity";
import { routineRunsWaiting } from "../parallel-approvals";

// Only a visible project roster takes over the bot's waiting indicator.
// An unrelated approval still needs its own signal on the bot.
export const ProjectRosterViewer = createContext<string | null>(null);

export function waitsShownInProjects(bot: Bot, viewer: string | null, tasks = sidebarBotActivityTasks(bot, {})) {
  if (!viewer || !bot.projects?.length || routineRunsWaiting(bot).length) return false;
  const waiting = tasks.filter(task => task.activity === "waiting-on-you");
  if (!waiting.length || (bot.waitingOn && !waiting.some(task => task.threadId === bot.waitingOn?.threadId))) return false;
  const entries = projectList([bot], viewer);
  return waiting.every(task => entries.some(entry => entry.project.id === task.projectId));
}
