// M-20261216-012, D-20261216-056: a project's description, place and
// instructions are settings like every other (AGENTS.md "Bots": every setting
// is an action of sagax_settings). Each change is the route the project page
// calls (server/routes/bots-core-projects.ts, bots-core-project-content.ts),
// replayed with the person's own session, so only the project person reaches
// it. `value.project` names the project by its id, which bot.projects lists.
// The Projects switch's own row stays in shared/personalize-settings.ts,
// which adds these with it.
import type { SettingRead, SettingSpec } from "./settings-spec.ts";

/** One path segment: a plain id as it is, anything else encoded. */
const enc = (value: string): string => /^[\w.:@+-]+$/.test(value) ? value : encodeURIComponent(value);

/** The project id a value names: `{project: id}` or the id itself. */
function projectOf(value: unknown): string | undefined {
  const id = typeof value === "string" ? value : value && typeof value === "object" ? (value as { project?: unknown }).project : undefined;
  return typeof id === "string" && /^[\w-]{1,80}$/.test(id.trim()) ? id.trim() : undefined;
}

const projectsRead = (): SettingRead => ({
  path: "/api/bots", query: { messages: "0" }, list: "bots", match: "id", field: "projects",
  // folders that carry a project only: a plain folder is a label
  shape: (value) => (Array.isArray(value) ? value : []).filter((folder) => folder && typeof folder === "object" && "project" in folder),
});

const NEEDS_ID = "value is {project: <its id from bot.projects>, ...}.";

export function addProjectSettings(add: (spec: SettingSpec) => void): void {
  add({
    key: "bot.projects", family: "bot", target: "bot", value: "object",
    label: "Its projects (read only: each project's id, name, emoji, description, place and content summary; project.description, project.place and project.instructions change one)",
    where: "Sidebar > Projects",
    read: () => projectsRead(),
    write: () => "bot.projects is read only: project.description, project.place and project.instructions change one project.",
  });
  add({
    key: "project.description", family: "bot", target: "bot", value: "object",
    label: "A project's description ({project: id, description: up to 300 characters, or null to clear it})",
    where: "Project page > Edit",
    read: () => projectsRead(),
    write: (ids, v) => {
      const project = projectOf(v);
      const description = (v as { description?: unknown } | null)?.description;
      return project ? { method: "PATCH", path: `/api/bots/${enc(ids.target!)}/projects/${project}`, body: { project: { description: description ?? null } } } : NEEDS_ID;
    },
  });
  add({
    key: "project.place", family: "bot", target: "bot", value: "object",
    label: "Where a project lives ({project: id, place: {where: auto|cloud|this_computer|local_vm, device?: a computer of the person, folder?}}; null follows Auto)",
    where: "Project page > Place > Change",
    read: () => projectsRead(),
    write: (ids, v) => {
      const project = projectOf(v);
      const place = (v as { place?: unknown } | null)?.place;
      return project ? { method: "PATCH", path: `/api/bots/${enc(ids.target!)}/projects/${project}`, body: { project: { place: place ?? null } } } : NEEDS_ID;
    },
  });
  add({
    key: "project.instructions", family: "bot", target: "bot", value: "object",
    label: "A project's instructions, read every turn of its conversations (get: value {project: id}; set: {project: id, text}, empty text removes them; at most 12,000 bytes)",
    where: "Project page > Instructions",
    read: (ids, arg) => {
      const project = projectOf(arg);
      return project ? { path: `/api/bots/${enc(ids.target!)}/projects/${project}/content`, field: "instructions", maxChars: 14_000 } : projectsRead();
    },
    write: (ids, v) => {
      const project = projectOf(v);
      const text = (v as { text?: unknown } | null)?.text;
      if (!project) return NEEDS_ID;
      return typeof text === "string" ? { method: "PUT", path: `/api/bots/${enc(ids.target!)}/projects/${project}/instructions`, body: { text } } : "value is {project: id, text}.";
    },
  });
}
