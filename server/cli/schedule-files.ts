// `sagax schedules export` and `apply`: a team's routine schedules in a team
// file (team-manifest.ts), applied to another team. Both talk to the running
// server's own routes, so the server decides who may read and change what.
// The file carries a routine's name, prompt and clock schedule, never what it
// may reach.

import { writeFileAtomic } from "../atomic.ts";
import { readAtRestTextSync } from "../encryption/content-at-rest.ts";
import { createTeamManifest, parseTeamManifest, type TeamManifestRoutine } from "../team/team-manifest.ts";

export type ScheduleApi = (path: string, init?: { method?: string; body?: string }) => Promise<{ status: number; body: any }>;

type Failed = { ok: false; error: string };
type Note = { bot: string; routine: string; reason: string };
export type ScheduleExport = { ok: true; team: string; routines: number; skipped: Note[]; notes?: Note[] } | Failed;
export type ScheduleApply = { ok: true; team: string; created: number; updated: number; unchanged: number } | Failed;

class Refused extends Error {}

async function call(api: ScheduleApi, path: string, method = "GET", body?: unknown): Promise<any> {
  const answer = await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (answer.status >= 300) throw new Refused(typeof answer.body?.error === "string" ? answer.body.error : `The server answered ${answer.status}.`);
  return answer.body;
}

/** The team's bots and every routine aimed at a bot, oldest first. */
async function readTeam(api: ScheduleApi, team: string) {
  const wanted = team.trim().toLowerCase();
  const bots: any[] = (await call(api, "/api/bots?messages=0")).bots
    .filter((bot: any) => !bot.hidden && (bot.section ?? "").trim().toLowerCase() === wanted);
  if (!bots.length) throw new Refused("No team with that name here.");
  const routines: any[] = [...(await call(api, "/api/routines")).routines]
    .filter((routine) => (routine.target ?? "bot") === "bot")
    .sort((a, b) => a.createdAt - b.createdAt);
  return { name: bots[0].section.trim() as string, bots, routines };
}

/** A clock schedule as cron. A daily one has no zone of its own: the server
 * says which it reads it in. Other kinds answer null. */
async function cronSchedule(api: ScheduleApi, routine: any): Promise<TeamManifestRoutine["schedule"] | null> {
  const { schedule } = routine;
  if (schedule?.type === "cron") return schedule;
  if (schedule?.type !== "daily") return null;
  const { timeZone } = await call(api, `/api/routines/${encodeURIComponent(routine.id)}?schedule=1`);
  const [hour, minute] = String(schedule.time).split(":").map(Number);
  return { type: "cron", expression: `${minute} ${hour} * * ${schedule.weekdays.join(",") || "*"}`, timeZone };
}

async function attempt<T extends { ok: true }>(work: () => Promise<T>): Promise<T | Failed> {
  try {
    return await work();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function exportSchedules(api: ScheduleApi, team: string, file: string): Promise<ScheduleExport> {
  return attempt(async () => {
    const source = await readTeam(api, team);
    const skipped: Note[] = [];
    const notes: Note[] = [];
    const members: Array<{ bot: any; routines: TeamManifestRoutine[] }> = [];
    for (const bot of source.bots) {
      const routines: TeamManifestRoutine[] = [];
      for (const routine of source.routines.filter((entry) => entry.botId === bot.id)) {
        // another person's routine is listed without its prompt
        const schedule = routine.prompt ? await cronSchedule(api, routine) : null;
        if (schedule) {
          routines.push({ name: routine.name, prompt: routine.prompt, schedule });
          if (routine.schedule.timing === "flexible") notes.push({ bot: bot.name, routine: routine.name, reason: "Exported at its set time: the flexible start window is not carried." });
        } else skipped.push({ bot: bot.name, routine: routine.name, reason: routine.prompt ? "Only clock schedules can be exported." : "This routine belongs to someone else." });
      }
      if (routines.length) members.push({ bot, routines });
    }
    if (!members.length) throw new Refused("That team has no schedule to export.");
    const manifest = createTeamManifest(
      { name: source.name, memberIds: members.map(({ bot }) => bot.id) },
      members.map(({ bot, routines }) => ({ id: bot.id, name: bot.name, title: "", description: "", color: bot.color, routines })),
    );
    writeFileAtomic(file, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    return { ok: true, team: source.name, routines: members.reduce((sum, member) => sum + member.routines.length, 0), skipped, ...(notes.length ? { notes } : {}) };
  });
}

/** A routine is the same one when its bot and name match (the nth of a name
 * matches the nth). A new one starts paused, like any routine that arrives
 * from a file; an update leaves it on or off as it was. */
export function applySchedules(api: ScheduleApi, file: string, team: string): Promise<ScheduleApply> {
  return attempt(async () => {
    let text: string;
    try { text = readAtRestTextSync(file); } catch { throw new Refused("The team file could not be read."); }
    const manifest = parseTeamManifest(JSON.parse(text));
    const target = await readTeam(api, team);
    // every bot is found before anything is written
    const unmatched: string[] = [];
    const wanted = manifest.team.members.flatMap((member) => {
      if (!member.routines?.length) return [];
      const named = target.bots.filter((bot) => bot.name.trim().toLowerCase() === member.name.toLowerCase());
      if (named.length !== 1) unmatched.push(member.name);
      return member.routines.map((routine) => ({ botId: named[0]?.id as string, routine }));
    });
    if (unmatched.length) throw new Refused(`That team has no single bot named: ${unmatched.join(", ")}.`);
    const counts = { created: 0, updated: 0, unchanged: 0 };
    const taken = new Set<string>();
    for (const { botId, routine: { name, prompt, schedule } } of wanted) {
      const same = target.routines.find((entry) => entry.botId === botId && entry.name === name && !taken.has(entry.id));
      if (!same) {
        await call(api, "/api/routines", "POST", { botId, name, prompt, schedule, enabled: false });
        counts.created += 1;
        continue;
      }
      taken.add(same.id);
      const current = same.schedule;
      if (same.prompt === prompt && current.type === "cron" && current.expression === schedule.expression
        && current.timeZone === schedule.timeZone && current.endDate === schedule.endDate) {
        counts.unchanged += 1;
        continue;
      }
      await call(api, `/api/routines/${encodeURIComponent(same.id)}`, "PATCH", { prompt, schedule });
      counts.updated += 1;
    }
    return { ok: true, team: target.name, ...counts };
  });
}
