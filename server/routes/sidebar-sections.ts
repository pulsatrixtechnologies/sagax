// Sidebar team sections (#1388 slice P1): list, rename, delete, membership.
import { isEmptyTeam, type TeamOccupancy } from "../../shared/team-occupancy.ts";
import { z } from "zod";
import { botListBound } from "../bots/workspace-bot-limit.ts";
import type { DepartmentLayoutReport } from "../../shared/team-setup.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { TeamComputers } from "../computer/team-computers.ts";
import type { RemoteHostTeams } from "../remote-support/remote-host-teams.ts";
import type { SectionChannels } from "../rooms/section-channels.ts";
import { sameTeamLink } from "../rooms/section-link.ts";
import type { BotRecord, Store } from "../store.ts";
import { PASS, type RouteHandler } from "./table.ts";

const createSidebarSectionSchema = (bound: number) => z.object({
  name: z.string(),
  botIds: z.array(z.string().regex(/^[\w-]+$/)).max(bound).default([]),
}).strict();

const layoutReportSchema = z.object({ at: z.number().finite(), device: z.string().regex(/^[\w-]{1,64}$/), edited: z.boolean() }).strict();

export interface SidebarSectionsRouteDeps {
  /** Solo only (#11180): a device says its departments were changed by hand
   * since the latest department plan. */
  reportLayout?(report: DepartmentLayoutReport): void;
  sections(): readonly string[];
  /** #2045: the teams this caller may see and manage (their own on an
   * organization server). Every other team answers as if it did not exist. */
  sectionsFor?(auth: RequestAuth): readonly string[];
  /** #2045: a new team belongs to whoever created it. */
  onSectionCreated?(section: string, auth: RequestAuth): void;
  /** #2045: resolve the caller's stable section id for a display name. */
  sectionIdFor?(section: string, auth: RequestAuth): string | undefined;
  /** #2045: whether this caller may file this bot in a team (their own bot
   * on an organization server). Absent: every bot. */
  mayFile?(auth: RequestAuth, bot: BotRecord): boolean;
  bot(id: string): BotRecord | undefined;
  /** Throws Error & { status: 409 } when a team computer change is unsafe. */
  assertTeamComputerChangeIdle(before: BotRecord, after: BotRecord): void;
  teamComputerForSection(section: string, auth?: RequestAuth): unknown;
  sectionContent(section: string, auth: RequestAuth): Pick<TeamOccupancy, "instructions" | "memory" | "settings">;
  sectionOccupied(section: string, auth: RequestAuth): boolean;
  deleteSection(section: string, auth: RequestAuth): string | null;
  renameSection(section: string, nextName: string, auth: RequestAuth): string | null;
  updateTeamMembers(
    section: string,
    addBotIds: string[],
    removeBotIds: string[],
    sectionId?: string,
  ): { ok: true; bots: BotRecord[] } | { ok: false; reason: string };
  setBotsSection(
    botIds: string[],
    name: string,
    sectionId?: string,
  ): { ok: true; bots: BotRecord[] } | { ok: false };
  wireBot(bot: BotRecord): unknown;
  /** How many bots are already there; a section always takes them all. */
  botCount?(): number;
  /** #2045: optional owner so another person's same-named team stays. */
  onSectionRemoved?(section: string, auth: RequestAuth): void;
  onSectionRenamed?(from: string, to: string, auth: RequestAuth): void;
}

/** Single and bulk deletion resolve the same owner and stable team id. */
export function sectionDeletion({ store, sectionChannels, teamComputers, remoteHostTeams, localPrincipalId, ownedBy }: {
  store: Pick<Store, "bots" | "groups" | "deleteSection" | "deleteSectionForOwner">;
  sectionChannels: Pick<SectionChannels, "byNameForOwner"> | null;
  teamComputers: Pick<TeamComputers, "forSection">;
  remoteHostTeams: Pick<RemoteHostTeams, "forPrincipal">;
  localPrincipalId: () => string;
  ownedBy: (bot: BotRecord, owner: string) => boolean;
}): Pick<SidebarSectionsRouteDeps, "sectionIdFor" | "teamComputerForSection" | "sectionOccupied" | "deleteSection"> {
  const principal = (auth: RequestAuth) => auth.kind === "session" ? auth.session.principalId?.trim() || localPrincipalId() : localPrincipalId();
  const sectionIdFor = (name: string, auth: RequestAuth) => sectionChannels?.byNameForOwner(name, principal(auth))?.id;
  return {
    sectionIdFor,
    teamComputerForSection: (name, auth) => teamComputers.forSection(name, auth ? sectionIdFor(name, auth) : undefined),
    sectionOccupied: (name, auth) => {
      const owner = principal(auth);
      const record = sectionChannels?.byNameForOwner(name, owner);
      if (sectionChannels && (!record || record.members.length)) return true;
      const link = { name, id: record?.id };
      return store.bots.some(bot => sameTeamLink(bot, link) && (!sectionChannels || ownedBy(bot, owner)))
        || store.groups.some(group => sameTeamLink(group, link))
        || [...remoteHostTeams.forPrincipal(owner).values()].some(host => sameTeamLink(host, link));
    },
    deleteSection: (name, auth) => sectionChannels
      ? store.deleteSectionForOwner(name, principal(auth), sectionIdFor(name, auth)) ?? null
      : store.deleteSection(name) ?? null,
  };
}

export function createSidebarSectionsRoutes(deps: SidebarSectionsRouteDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (!path.startsWith("/api/sidebar-sections")) return PASS;
    const listed = () => (deps.sectionsFor ? deps.sectionsFor(auth) : deps.sections());
    const mine = (section: string) => listed().includes(section);
    const unfileable = (ids: readonly string[]) => ids.some((id) => {
      const found = deps.bot(id);
      return Boolean(found && deps.mayFile && !deps.mayFile(auth, found));
    });
    const occupancy = (name: string): TeamOccupancy => {
      // A visible shared team may belong to someone else. Do not look up
      // computer or storage details when the viewer cannot remove it.
      if (deps.sectionOccupied(name, auth)) return { members: true };
      return { computer: Boolean(deps.teamComputerForSection(name, auth)), ...deps.sectionContent(name, auth) };
    };
    const snapshot = () => {
      const sections = listed();
      return { sections, occupancy: Object.fromEntries(sections.map(name => [name, occupancy(name)])) };
    };
    if (path === "/api/sidebar-sections" && method === "GET") {
      if (url.searchParams.get("empty") === "1") return json(res, 200, snapshot());
      return json(res, 200, { sections: listed() });
    }
    if (path === "/api/sidebar-sections" && method === "DELETE" && url.searchParams.get("empty") === "1") {
      const parsed = z.object({ sections: z.array(z.string().trim().min(1).max(60)).nonempty() }).strict().safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "Choose the teams to check" });
      const removed: string[] = [];
      for (const name of new Set(parsed.data.sections)) {
        // Ordinary deletion moves members to General. Never do that on cleanup.
        if (!mine(name) || !isEmptyTeam(occupancy(name))) continue;
        if (deps.deleteSection(name, auth)) continue;
        deps.onSectionRemoved?.(name, auth);
        removed.push(name);
      }
      return json(res, 200, { ...snapshot(), removed });
    }
    if (path === "/api/sidebar-sections" && (method === "PATCH" || method === "DELETE")) {
      const section = url.searchParams.get("section")?.trim();
      if (!section) return json(res, 400, { error: "Choose a named team" });
      if (!mine(section)) return json(res, 404, { error: "No such team" });
      if (method === "DELETE" && deps.teamComputerForSection(section, auth)) {
        return json(res, 409, { error: "Unassign this team's computer before deleting the team" });
      }
      let nextName: string | null = null;
      if (method === "PATCH") {
        const parsed = z.object({ name: z.string().trim().min(1).max(60) }).strict().safeParse(await readBody(req));
        if (!parsed.success) return json(res, 400, { error: "Team name must be 1 to 60 characters" });
        nextName = parsed.data.name;
        // #2045: conflict only against this person's teams. Another person's
        // same name must never surface as "name taken".
        if (nextName !== section && listed().includes(nextName)) return json(res, 409, { error: "A team with that name already exists" });
      }
      const error = nextName === null
        ? deps.deleteSection(section, auth)
        : deps.renameSection(section, nextName, auth);
      if (error) return json(res, error === "No such team" ? 404 : 409, { error });
      // Slice 4: the section's channel record follows its name.
      if (nextName === null) deps.onSectionRemoved?.(section, auth);
      else deps.onSectionRenamed?.(section, nextName, auth);
      return json(res, 200, { sections: listed() });
    }
    if (method === "PUT" && path === "/api/sidebar-sections" && url.searchParams.get("layout") === "1") {
      if (!deps.reportLayout) return json(res, 404, { error: "This server keeps the layout itself" });
      const parsed = layoutReportSchema.safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "Provide at, device and edited" });
      deps.reportLayout(parsed.data);
      return json(res, 200, { ok: true });
    }
    if (method === "PUT" && path === "/api/sidebar-sections") {
      const section = url.searchParams.get("section")?.trim();
      if (!section || !mine(section)) return json(res, 404, { error: "No such team" });
      const ids = z.array(z.string().regex(/^[\w-]+$/)).max(botListBound(deps.botCount?.() ?? 0));
      const parsed = z.object({ addBotIds: ids, removeBotIds: ids }).strict().safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "Provide addBotIds and removeBotIds" });
      if (unfileable([...parsed.data.addBotIds, ...parsed.data.removeBotIds])) return json(res, 403, { error: "Only your own bots go in your teams" });
      for (const [botIds, destination] of [[parsed.data.addBotIds, section], [parsed.data.removeBotIds, undefined]] as const) {
        for (const id of botIds) {
          const bot = deps.bot(id);
          if (bot) deps.assertTeamComputerChangeIdle(bot, { ...bot, section: destination });
        }
      }
      const sectionId = deps.sectionIdFor?.(section, auth);
      const result = deps.updateTeamMembers(section, parsed.data.addBotIds, parsed.data.removeBotIds, sectionId);
      if (!result.ok) {
        return json(res, result.reason === "unavailable" ? 404 : 409, {
          error: result.reason === "membership-changed"
            ? "Team membership changed. Reopen the dialog and try again."
            : "One or more bots are unavailable",
        });
      }
      return json(res, 200, { sections: listed(), bots: result.bots.map(deps.wireBot) });
    }
    if (method === "POST" && path === "/api/sidebar-sections") {
      const bound = botListBound(deps.botCount?.() ?? 0);
      const parsed = createSidebarSectionSchema(bound).safeParse(await readBody(req));
      if (!parsed.success) {
        return json(res, 400, { error: `Provide a team name and up to ${bound} valid botIds` });
      }
      const name = parsed.data.name.trim();
      if (name.length > 60) {
        return json(res, 400, { error: "name must be at most 60 characters" });
      }
      const botIds = [...new Set(parsed.data.botIds)];
      if (!name && !botIds.length) return json(res, 400, { error: "Team name is required" });
      if (unfileable(botIds)) return json(res, 403, { error: "Only your own bots go in your teams" });
      // #2045: joining your own team is fine; creating the same display name
      // as someone else is fine. Only your own duplicate name is a 409.
      const own = Boolean(name) && mine(name);
      const created = Boolean(name) && !own;
      for (const botId of botIds) {
        const bot = deps.bot(botId);
        if (bot) deps.assertTeamComputerChangeIdle(bot, { ...bot, section: name || undefined });
      }
      // Create the channel first so the membership write can stamp sectionId.
      if (created) deps.onSectionCreated?.(name, auth);
      const sectionId = name ? deps.sectionIdFor?.(name, auth) : undefined;
      const result = deps.setBotsSection(botIds, name, sectionId);
      if (!result.ok) {
        return json(res, 404, { error: "one or more bots are unavailable" });
      }
      return json(res, 200, { section: name, sections: listed(), bots: result.bots.map(deps.wireBot) });
    }
    return PASS;
  };
}
