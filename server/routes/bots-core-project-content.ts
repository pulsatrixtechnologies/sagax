/**
 * A project's instructions and files (M-20261216-012, D-20261216-056):
 * GET /api/bots/:id/projects/:pid/content, PUT .../instructions, and
 * POST or DELETE .../files?name=. The text and the files stay in the bot's
 * folder (server/projects/project-content.ts); after each change the folder
 * record's summary is rewritten through the store, so the bot event
 * refreshes every device. A file is read back through the bot's Files
 * download (bot-workspace.ts), the one download route.
 *
 * The same gate as the folder edit: the bot's owner or an admin, and only
 * the project person (bots-core-projects.ts isProjectPerson): to anyone
 * else the project is absent. Never imports server/index.ts.
 */
import {
  PROJECT_FILE_MAX_BYTES,
  deleteProjectFile,
  listProjectFiles,
  projectFileName,
  readProjectInstructions,
  writeProjectFile,
  writeProjectInstructions,
  type ProjectWrite,
} from "../projects/project-content.ts";

import { readBytes } from "./bot-workspace.ts";
import type { BotsCoreRouteDeps } from "./bots-core-deps.ts";
import { isProjectPerson } from "./bots-core-projects.ts";
import { PASS, type RouteHandler } from "./table.ts";

export function createBotsCoreProjectContentRoutes(deps: BotsCoreRouteDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    const m = path.match(/^\/api\/bots\/([\w-]+)\/projects\/([\w-]+)\/(content|instructions|files)$/);
    const allowed = m && ((m[3] === "content" && method === "GET") || (m[3] === "instructions" && method === "PUT") || (m[3] === "files" && (method === "POST" || method === "DELETE")));
    if (!m || !allowed) return PASS;
    const { store, ownerOrAdminOf, projectBotTranscript, publicBot, viewerForApproval } = deps;
    const bot = store.bot(m[1]);
    if (!bot) return json(res, 404, { error: "no such bot" });
    if (!ownerOrAdminOf(auth, bot)) return json(res, 403, { error: "forbidden: only the bot owner or an admin can organize its folders", code: "bot_folders_owner_only" });
    const projectId = m[2]!;
    // To anyone but the project person the project is absent.
    if (!store.project(bot.id, projectId) || !isProjectPerson(deps, bot)) return json(res, 404, { error: "no such folder" });
    const answer = (status: number, extra: Record<string, unknown>) => json(res, status, {
      ...extra,
      project: store.project(bot.id, projectId),
      bot: projectBotTranscript(publicBot(store.bot(bot.id)!), viewerForApproval(auth)),
    });
    const fail = (result: Extract<ProjectWrite, { ok: false }>) => json(res, result.status, { error: result.error, code: result.code });
    const recount = () => store.patchProject(bot.id, projectId, { project: { files: listProjectFiles(bot.id, projectId).length || null } });

    if (m[3] === "content") {
      return json(res, 200, {
        instructions: readProjectInstructions(bot.id, projectId),
        files: listProjectFiles(bot.id, projectId),
        fileMaxBytes: PROJECT_FILE_MAX_BYTES,
      });
    }
    if (m[3] === "instructions") {
      const body = await readBody(req) as { text?: unknown } | null;
      if (!body || typeof body !== "object" || typeof body.text !== "string" || Object.keys(body).some((key) => key !== "text")) {
        return json(res, 400, { error: "send { text }: the project's instructions, empty to remove them" });
      }
      const written = writeProjectInstructions(bot.id, projectId, body.text);
      if (!written.ok) return fail(written);
      store.patchProject(bot.id, projectId, { project: { instructions: written.summary } });
      return answer(200, { instructions: readProjectInstructions(bot.id, projectId) });
    }
    const name = projectFileName(url.searchParams.get("name"));
    if (!name) return json(res, 400, { error: "name must be one file name: letters, digits, spaces, dots, dashes or underscores" });
    if (method === "DELETE") {
      const removed = deleteProjectFile(bot.id, projectId, name);
      if (!removed.ok) return fail(removed);
      recount();
      return answer(200, { files: listProjectFiles(bot.id, projectId) });
    }
    const overwrite = url.searchParams.get("overwrite") === "1" || url.searchParams.get("overwrite") === "true";
    const bytes = await readBytes(req, PROJECT_FILE_MAX_BYTES);
    if (bytes === null) return json(res, 413, { error: `File is over ${Math.round(PROJECT_FILE_MAX_BYTES / (1024 * 1024))} MB.`, code: "too-large" });
    const written = writeProjectFile(bot.id, projectId, name, bytes, overwrite);
    if (!written.ok) return fail(written);
    recount();
    return answer(201, { files: listProjectFiles(bot.id, projectId) });
  };
}
