/**
 * Project folder order, create, patch and delete (#1388 B1).
 * Own match scratch. /projects/order stays ahead of /projects/:id.
 * Never imports server/index.ts.
 */
import { validateBotCwd } from "../bots/bot-cwd.ts";
import { removeProjectContent } from "../projects/project-content.ts";
import { parseFolderBody, parseFolderOrder } from "../threads/thread-folders.ts";

import { BOT_FIELD_PERMISSIONS, permissionRefusal } from "../../shared/permissions.ts";

import type { BotsCoreRouteDeps } from "./bots-core-deps.ts";
import { PASS, type RouteHandler } from "./table.ts";

/** A folder without the `project` sub-object: the plain label. */
const hasProject = (folder: { project?: unknown } | undefined | null): boolean => Boolean(folder && folder.project !== undefined);

/** A project belongs to its person (M-20261216-012): on an organization
 * server only the bot's person accepts a `project` key and touches a folder
 * that carries one, its instructions and its files. Solo: the operator is
 * the person. */
export function isProjectPerson(deps: Pick<BotsCoreRouteDeps, "scopedThreadViewer" | "localPrincipalId" | "effectiveBotOwner">, bot: { ownerUserId?: unknown }): boolean {
  const person = (deps.scopedThreadViewer() ?? deps.localPrincipalId()).trim().toLowerCase();
  return person === deps.effectiveBotOwner(bot).trim().toLowerCase();
}

export function createBotsCoreProjectsRoutes(deps: BotsCoreRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    const {
      store,
      viewerForApproval,
      projectBotTranscript,
      publicBot,
      ownerOrAdminOf,
      callerCan,
      memberFolderRefusal,
      memberFolderPrincipal,
      scopedThreadViewer,
      localPrincipalId,
      personComputers,
    } = deps;
    const IDENTITY = deps.identity;
    let m: RegExpMatchArray | null = null;

    const projectPerson = (bot: { ownerUserId?: unknown }) => isProjectPerson(deps, bot);
    /** The record a viewer other than the person may be shown: the folder
     * without its project sub-object, never its description or place. */
    const shownFor = <T extends { project?: unknown }>(record: T, mine: boolean): T => {
      if (mine || record.project === undefined) return record;
      const { project: _dropped, ...rest } = record as T & { project?: unknown };
      return rest as T;
    };

    m = path.match(/^\/api\/bots\/([\w-]+)\/projects\/order$/);
    if (m && method === "PATCH") {
      const bot = store.bot(m[1]);
      if (!bot) return json(res, 404, { error: "no such bot" });
      // A client session organizes the folders of a bot it owns (its own
      // threads), never another person's bot.
      if (!ownerOrAdminOf(auth, bot)) return json(res, 403, { error: "forbidden: only the bot owner or an admin can organize its folders", code: "bot_folders_owner_only" });
      const mine = projectPerson(bot);
      const order = parseFolderOrder(await readBody(req));
      if (!order.ok) return json(res, 400, { error: order.error });
      // A project folder is absent to anyone else: they order the plain
      // folders only, each project folder keeps its place, and the answer
      // lists only what they may see.
      let projectIds = order.projectIds;
      if (!mine) {
        const all = (bot.projects ?? []) as Array<{ id?: unknown; project?: unknown }>;
        if (projectIds.some((id) => hasProject(all.find((folder) => folder.id === id)))) {
          return json(res, 400, { error: "projectIds must include each of this bot's folders exactly once" });
        }
        const plain = [...projectIds];
        projectIds = [...all.map((folder) => hasProject(folder) ? String(folder.id) : plain.shift() ?? ""), ...plain];
      }
      const projects = store.reorderProjects(bot.id, projectIds);
      if (!projects) return json(res, 400, { error: "projectIds must include each of this bot's folders exactly once" });
      const shown = mine ? projects : projects.filter((project) => !hasProject(project as { project?: unknown }));
      return json(res, 200, { projects: shown, bot: projectBotTranscript(publicBot(bot), viewerForApproval(auth)) });
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/projects(?:\/([\w-]+))?$/);
    if (m && ((method === "POST" && !m[2]) || (method === "PATCH" && m[2]) || (method === "DELETE" && m[2]))) {
      const bot = store.bot(m[1]);
      if (!bot) return json(res, 404, { error: "no such bot" });
      if (!ownerOrAdminOf(auth, bot)) return json(res, 403, { error: "forbidden: only the bot owner or an admin can organize its folders", code: "bot_folders_owner_only" });
      const mine = projectPerson(bot);
      const target = m[2] ? store.project(bot.id, m[2]) : undefined;
      if (m[2] && !target) return json(res, 404, { error: "no such folder" });
      const body = (await readBody(req)) as Record<string, unknown>;
      // To anyone but the person, a folder that carries a project is absent,
      // and a project edit is not theirs to make.
      if (!mine && (hasProject(target as { project?: unknown } | undefined) || (method === "PATCH" && Boolean(body) && typeof body === "object" && !Array.isArray(body) && "project" in body))) {
        return json(res, 404, { error: "no such folder" });
      }
      if (method === "DELETE") {
        // Its instructions and files go with it; its conversations stay.
        if (hasProject(target as { project?: unknown } | undefined)) removeProjectContent(bot.id, m[2]!);
        const updated = store.deleteProject(bot.id, m[2]!);
        return json(res, 200, { bot: projectBotTranscript(publicBot(updated!), viewerForApproval(auth)) });
      }
      const folder = parseFolderBody(body, method === "POST", true);
      if (!folder.ok) return json(res, 400, { error: folder.error });
      const patch = folder.patch;
      // A project place with a folder is checked where it lives (the place
      // the person chose), never on this server's disk for a computer: the
      // folder right first, then the place itself.
      const place = patch.project?.place;
      if (place?.folder !== undefined) {
        const folderPermission = BOT_FIELD_PERMISSIONS.cwd!;
        if (!auth.scopes.includes("admin") && !(IDENTITY.kind === "perspicax" && callerCan(auth, folderPermission))) {
          return json(res, 403, { error: "Choosing a working folder needs the right to choose your bots' working folder.", ...(IDENTITY.kind === "perspicax" ? permissionRefusal(folderPermission) : {}) });
        }
        // A solo server is the computer: This computer without a device is
        // a folder of this server, checked like the cloud's.
        if (place.where === "cloud" || (place.where === "this_computer" && !place.device && IDENTITY.kind !== "perspicax")) {
          // Cloud runs on the server: the member's own server folders only,
          // the refusal never skipped, and the resolved path is stored.
          const checked = validateBotCwd(place.folder);
          if (!checked.ok) return json(res, 400, { error: checked.error });
          const outside = memberFolderRefusal(memberFolderPrincipal(auth), checked.cwd);
          if (outside) return json(res, 403, { ...outside, field: "cwd" });
          place.folder = checked.cwd ?? place.folder;
        } else {
          // A computer place stays on that computer: its key must be one of
          // the person's own computers, and the folder text is theirs.
          const person = scopedThreadViewer() ?? localPrincipalId();
          if (!place.device) return json(res, 400, { error: "A project on a computer must name the computer: send its device", code: "project_place_device_required" });
          if (!personComputers(person).some((computer) => computer.key === place.device)) {
            return json(res, 400, { error: "That computer is not one of yours.", code: "project_place_device_unknown" });
          }
        }
      }
      const project = method === "POST"
        ? store.createProject(bot.id, patch.name!, patch.emoji)
        : store.patchProject(bot.id, m[2]!, patch);
      return json(res, method === "POST" ? 201 : 200, { project: shownFor(project as { project?: unknown }, mine) as typeof project, bot: projectBotTranscript(publicBot(bot), viewerForApproval(auth)) });
    }
    return PASS;
  };
}