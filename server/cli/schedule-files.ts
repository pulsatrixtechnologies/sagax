// `sagax schedules export` and `apply`: a team's routine schedules in a team
// file (team-manifest.ts), applied to another team. Both talk to the running
// server's own routes, so the server decides who may read and change what.
// The file carries a routine's name, prompt, clock schedule and what holds its
// runs back, never a grant or who it acts as.

import { writeFileAtomic } from "../atomic.ts";
import { readAtRestTextSync } from "../encryption/content-at-rest.ts";
import { createTeamManifest, parseTeamManifest, type TeamManifestRoutine } from "../team/team-manifest.ts";

export type ScheduleApi = (path: string, init?: { method?: string; body?: string }) => Promise<{ status: number; body: any }>;

type Note = { bot: string; routine: string; reason: string };
type Failed = { ok: false; error: string; skipped?: Note[] };
export type ScheduleExport = { ok: true; team: string; routines: number; skipped: Note[]; notes?: Note[] } | Failed;
export type ScheduleApply = { ok: true; team: string; created: number; updated: number; unchanged: number; skipped?: Note[] } | Failed;

class Refused extends Error {
  readonly skipped: Note[];
  status?: number;
  constructor(message: string, skipped: Note[] = []) {
    super(message);
    this.skipped = skipped;
  }
}

const PAST = "Its one-time date is already past.";
const isPast = (schedule: any) => schedule.type === "once" && schedule.at <= Date.now();

async function call(api: ScheduleApi, path: string, method = "GET", body?: unknown): Promise<any> {
  const answer = await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (answer.status >= 300) {
    const error = new Refused(typeof answer.body?.error === "string" ? answer.body.error : `The server answered ${answer.status}.`);
    error.status = answer.status;
    throw error;
  }
  return answer.body;
}

/** One routine's write. A 400 is about that routine (a schedule that has ended
 * on a copy that is on, say): its words come back, and the others go on. */
async function refusalOf(write: Promise<unknown>): Promise<string | undefined> {
  try {
    await write;
  } catch (error) {
    if (error instanceof Refused && error.status === 400) return error.message;
    throw error;
  }
}

/** The team's bots and every routine, oldest first. The server keeps names
 * that differ by case as two teams, so another case is taken only when it can
 * mean one team. */
async function readTeam(api: ScheduleApi, team: string) {
  const answer = await call(api, "/api/bots?messages=0");
  // every team the server knows, so an exact name never falls back to another case
  const sections = [...new Set<string>([...(answer.sections ?? []), ...answer.bots.map((bot: any) => bot.section)]
    .map((section) => (section ?? "").trim()).filter(Boolean))];
  const wanted = team.trim();
  const close = sections.filter((section) => section.toLowerCase() === wanted.toLowerCase());
  if (!close.length) throw new Refused("No team with that name here.");
  const name = close.includes(wanted) ? wanted : close.length === 1 ? close[0]! : undefined;
  if (!name) throw new Refused(`Several teams match that name. Use one exactly: ${close.join(", ")}.`);
  const bots: any[] = answer.bots.filter((bot: any) => !bot.hidden && bot.section?.trim() === name);
  if (!bots.length) throw new Refused("That team has no bot.");
  const routines: any[] = [...(await call(api, "/api/routines")).routines].sort((a, b) => a.createdAt - b.createdAt);
  return { name, bots, routines };
}

/** A schedule as the file carries it, without its flexible window. A daily one
 * has no zone of its own, so it travels as cron in the zone the server reads
 * it in. Triggers answer null. */
async function fileSchedule(api: ScheduleApi, routine: any): Promise<TeamManifestRoutine["schedule"] | null> {
  const { timing: _timing, windowEarlyMinutes: _early, windowLateMinutes: _late, ...schedule } = routine.schedule;
  if (schedule.type === "cron" || schedule.type === "interval" || schedule.type === "once") return schedule;
  if (schedule.type !== "daily") return null;
  const { timeZone } = await call(api, `/api/routines/${encodeURIComponent(routine.id)}?schedule=1`);
  const [hour, minute] = String(schedule.time).split(":").map(Number);
  return { type: "cron", expression: `${minute} ${hour} * * ${schedule.weekdays.join(",") || "*"}`, timeZone };
}

/** Why a routine stays behind, or null. */
function leftBehind(routine: any): string | null {
  // another person's routine is listed without its prompt
  if (!routine.prompt) return "This routine belongs to someone else.";
  if ((routine.target ?? "bot") !== "bot") return "A room goal routine belongs to its room and cannot travel.";
  if (routine.precheck) return "A watch routine cannot travel: the file carries no check, so it would run every time.";
  if (isPast(routine.schedule)) return PAST;
  return null;
}

/** What holds a routine's runs back, as the file carries it. */
const limitsOf = (routine: any): Pick<TeamManifestRoutine, "access" | "timeoutMinutes" | "onlyWhenPresent" | "requires"> => ({
  ...(routine.access === "read-and-draft" ? { access: "read-and-draft" as const } : {}),
  ...(routine.timeoutMinutes ? { timeoutMinutes: routine.timeoutMinutes } : {}),
  ...(routine.onlyWhenPresent ? { onlyWhenPresent: true as const } : {}),
  ...requirementsOf(routine.requires),
});

/** Requirements with nothing empty and each list in one order, so two can be compared. */
function requirementsOf(...all: any[]): Pick<TeamManifestRoutine, "requires"> {
  const names = (key: "skills" | "mcpServers") => [...new Set<string>(all.flatMap((one) => one?.[key] ?? []))].sort();
  const skills = names("skills");
  const mcpServers = names("mcpServers");
  const requires = {
    ...(all.some((one) => one?.computer) ? { computer: true as const } : {}),
    ...(skills.length ? { skills } : {}),
    ...(mcpServers.length ? { mcpServers } : {}),
  };
  return Object.keys(requires).length ? { requires } : {};
}
const limitsKey = (routine: any) => JSON.stringify(limitsOf(routine));

/** The limits a copy still lacks: apply adds or tightens one, never lifts it. */
function tighter(copy: any, wanted: ReturnType<typeof limitsOf>) {
  const { timeoutMinutes, requires, ...rest } = wanted;
  const joined = requirementsOf(copy.requires, requires);
  return {
    ...(JSON.stringify(joined) === JSON.stringify(requirementsOf(copy.requires)) ? {} : joined),
    ...Object.fromEntries(Object.entries(rest).filter(([key, value]) => copy[key] !== value)),
    ...(timeoutMinutes && !(copy.timeoutMinutes <= timeoutMinutes) ? { timeoutMinutes } : {}),
  };
}

/** What a copy does not get, said at export. */
const DROPPED: ReadonlyArray<[(routine: any) => boolean, string]> = [
  [(routine) => routine.schedule.timing === "flexible", "Exported at its set time: the flexible start window is not carried."],
  [(routine) => routine.runOn === "cloud", "Runs in the cloud there: the copy runs on this computer."],
  [(routine) => Boolean(routine.attachments?.length), "Exported without its attached files: add them to the copy."],
  [(routine) => Boolean(routine.actAs), "Exported without the role it acts as: choose it on the copy."],
];

/** The rest of a routine's own settings: none travels, so each one set is named. */
const SETTINGS: ReadonlyArray<[(routine: any) => boolean, string]> = [
  [(routine) => Boolean(routine.model), "model"],
  [(routine) => Boolean(routine.effort), "effort"],
  [(routine) => Boolean(routine.subagentModel), "sub-agent model"],
  [(routine) => Boolean(routine.continuity), "continuity"],
  [(routine) => Boolean(routine.sameConversation), "same conversation"],
  [(routine) => routine.overlap === "queue", "overlap"],
  [(routine) => Boolean(routine.runOnStartup), "run on start"],
  [(routine) => typeof routine.postResults === "boolean", "posting results"],
  [(routine) => routine.autoPauseAfter !== undefined, "auto-pause"],
  [(routine) => Boolean(routine.phoneLine), "phone alert text"],
  [(routine) => Boolean(routine.mailAlias), "mail alias"],
  [(routine) => Boolean(routine.folder), "folder"],
  [(routine) => Boolean(routine.outcome), "outcome"],
  [(routine) => Boolean(routine.deleteWhenFinished), "deletion when finished"],
];

/** A target routine a file may update: a clock one, aimed at its bot. */
const onClock = (routine: any) => ["cron", "daily", "interval", "once"].includes(routine.schedule.type);

/** What two schedules are compared on. */
const scheduleKey = (schedule: any) => JSON.stringify([schedule.type, schedule.expression, schedule.timeZone, schedule.endDate,
  schedule.at, schedule.time, schedule.everyMinutes, schedule.anchorAt,
  // the server sorts days, and drops an interval's when all seven are named
  schedule.type === "interval" && schedule.weekdays?.length === 7 ? undefined : schedule.weekdays && [...schedule.weekdays].sort(),
  schedule.window, schedule.endsAt]);

async function attempt<T extends { ok: true }>(work: () => Promise<T>): Promise<T | Failed> {
  try {
    return await work();
  } catch (error) {
    const skipped = error instanceof Refused && error.skipped.length ? { skipped: error.skipped } : {};
    return { ok: false, error: error instanceof Error ? error.message : String(error), ...skipped };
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
        let reason = leftBehind(routine);
        const schedule = reason ? null : await fileSchedule(api, routine);
        if (schedule) {
          routines.push({ name: routine.name, prompt: routine.prompt, schedule, ...limitsOf(routine) });
          const settings = SETTINGS.filter(([set]) => set(routine)).map(([, label]) => label);
          const reasons = [...DROPPED.filter(([applies]) => applies(routine)).map(([, note]) => note),
            ...(settings.length ? [`Its other settings are not carried: ${settings.join(", ")}.`] : [])];
          for (const reason of reasons) notes.push({ bot: bot.name, routine: routine.name, reason });
        } else {
          reason ??= "Event and limit-reset triggers cannot travel in a file.";
          skipped.push({ bot: bot.name, routine: routine.name, reason });
        }
      }
      if (routines.length) members.push({ bot, routines });
    }
    if (!members.length) throw new Refused("That team has no schedule to export.", skipped);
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
      return member.routines.map((routine) => ({ bot: member.name, botId: named[0]?.id as string, routine }));
    });
    if (unmatched.length) throw new Refused(`That team has no single bot named: ${unmatched.join(", ")}.`);
    const counts = { created: 0, updated: 0, unchanged: 0 };
    const skipped: Note[] = [];
    // Each file routine gets its own target of the same bot and name: first one
    // that already says the same, so same-named routines never trade places.
    const taken = new Set<string>();
    const matches = wanted.map((entry) => ({ ...entry, same: undefined as any }));
    for (const exact of [true, false]) {
      for (const match of matches) {
        if (match.same) continue;
        match.same = target.routines.find((entry) => entry.botId === match.botId && entry.name === match.routine.name
          && (entry.target ?? "bot") === "bot" && !taken.has(entry.id)
          && (!exact || (entry.prompt === match.routine.prompt && scheduleKey(entry.schedule) === scheduleKey(match.routine.schedule)
            && limitsKey(entry) === limitsKey(match.routine))));
        if (match.same) taken.add(match.same.id);
      }
    }
    for (const { bot, botId, same, routine } of matches) {
      const { name, prompt, schedule } = routine;
      const limits = limitsOf(routine);
      if (same && !onClock(same)) {
        skipped.push({ bot, routine: name, reason: "A routine of that name runs on a trigger there: it was left as it is." });
        continue;
      }
      const retimed = !same || scheduleKey(same.schedule) !== scheduleKey(schedule);
      const added = same ? tighter(same, limits) : limits;
      if (same && !retimed && same.prompt === prompt && !Object.keys(added).length) {
        counts.unchanged += 1;
      } else if (retimed && isPast(schedule)) {
        skipped.push({ bot, routine: name, reason: PAST });
      } else if (!same) {
        const refusal = await refusalOf(call(api, "/api/routines", "POST", { botId, name, prompt, schedule, ...limits, enabled: false }));
        if (refusal) skipped.push({ bot, routine: name, reason: refusal });
        else counts.created += 1;
      } else {
        // the server keeps an interval's days, window and end unless each is cleared
        const sent = schedule.type === "interval" ? { weekdays: null, window: null, endsAt: null, ...schedule } : schedule;
        const refusal = await refusalOf(call(api, `/api/routines/${encodeURIComponent(same.id)}`, "PATCH", {
          ...(same.prompt !== prompt ? { prompt } : {}),
          ...(retimed ? { schedule: sent } : {}),
          // the server turns an off routine back on for a future one-time date unless told otherwise
          ...(retimed && schedule.type === "once" && !same.enabled ? { enabled: false } : {}),
          ...added,
        }));
        if (refusal) skipped.push({ bot, routine: name, reason: refusal });
        else counts.updated += 1;
      }
    }
    return { ok: true, team: target.name, ...counts, ...(skipped.length ? { skipped } : {}) };
  });
}
