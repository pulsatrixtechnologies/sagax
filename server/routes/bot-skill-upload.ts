// Skills > Upload in the persona editor (server/skills/skill-upload.ts): a SKILL.md
// file, a zipped skill folder, or several at once, previewed first and then
// added disabled unless explicitly reviewed as an extension.
//
//   POST /api/bots/:id/skill-upload  { mode: "preview" | "install",
//                                      files: [{ name, data: base64 }] }
//
// preview answers what each file holds (name, description, scan warnings,
// files that are not imported) and why a file or a skill is refused; it
// writes nothing. install reads the same files again, refuses the whole
// upload (422, with the same preview) if anything in it is refused, and
// otherwise adds every skill. The rights are the skills routes' own (the
// bot's owner, someone who manages it, or an organization admin; never
// when an admin manages this person's integrations), passed in as
// `refusal`; every install is written to the admin activity log.
import { EXTENSION_MAX_SKILLS, safeExtensionSegment } from "../../shared/extension-folder.ts";
import { extensionDocuments } from "../skills/extension-preview.ts";
import type { IncomingMessage } from "node:http";
import { z } from "zod";

import type { RequestAuth } from "../auth/request-auth.ts";
import {
  SKILL_UPLOAD_BODY_MAX_BYTES,
  SKILL_UPLOAD_MAX_FILES,
  SKILL_UPLOAD_TOTAL_MAX_BYTES,
  previewItem,
  readSkillFolder,
  readSkillUpload,
  uploadFileName,
  type SkillFolderUpload,
  type SkillUploadFile,
} from "../skills/skill-upload.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface BotSkillUploadDeps {
  bot(id: string): { id: string } | null | undefined;
  /** Why this caller may not change the bot's skills, or null. */
  refusal(auth: RequestAuth, botId: string): { status: number; body: Record<string, unknown> } | null;
  /** The skill names the bot already has (its own, and assigned library ones). */
  existingNames(botId: string): string[];
  /** server/skills/skills.ts installSkill */
  install(botId: string, source: string, files: Array<{ path: string; content: string | Uint8Array }>, enabled: boolean): { name: string } | { error: string };
  audit?(auth: RequestAuth, req: IncomingMessage, row: { botId: string; names: string[]; files: string[]; enabled: boolean }): void;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const mode = z.enum(["preview", "install"]);
const name = z.string().min(1).max(512);
const bodySchema = z.discriminatedUnion("extension", [
  z.object({
    mode,
    extension: z.literal(false).optional(),
    // A file, a zip, or one skill folder with its companion files.
    files: z.array(z.object({
      name,
      data: z.string().optional(),
      files: z.array(z.object({ path: name, data: z.string() })).max(200).optional(),
    }).refine((file) => typeof file.data === "string" || (file.files?.length ?? 0) > 0, { message: "data or files" })).min(1).max(SKILL_UPLOAD_MAX_FILES),
  }),
  z.object({
    mode,
    extension: z.literal(true),
    files: z.tuple([z.object({
      name: name.refine(safeExtensionSegment),
      files: z.array(z.object({ path: name, data: z.string() })).min(1).max(EXTENSION_MAX_SKILLS),
    })]),
  }),
]);

export function createBotSkillUploadRoutes(deps: BotSkillUploadDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    const m = /^\/api\/bots\/([\w-]+)\/skill-upload$/.exec(path);
    if (!m || !(method === "POST")) return PASS;
    const botId = m[1]!;
    if (!deps.bot(botId)) return json(res, 404, { error: "no such bot" });
    const refused = deps.refusal(auth, botId);
    if (refused) return json(res, refused.status, refused.body);
    let raw: unknown;
    try {
      raw = await readBody(req, SKILL_UPLOAD_BODY_MAX_BYTES);
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status === 413) return json(res, 413, { error: `An upload is at most ${SKILL_UPLOAD_TOTAL_MAX_BYTES / (1024 * 1024)} MB.`, code: "too-large" });
      throw error;
    }
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success && (raw as { extension?: unknown } | null)?.extension === true && parsed.error.issues.some(issue =>
      issue.code === "too_big" && issue.path.join(".") === "files.0.files")) {
      return json(res, 400, { error: `An extension can contain up to ${EXTENSION_MAX_SKILLS} skills.`, code: "too-many" });
    }
    if (!parsed.success) return json(res, 400, { error: `send { mode: preview or install, files: 1 to ${SKILL_UPLOAD_MAX_FILES} of { name, data: base64 } }` });
    const files: SkillUploadFile[] = [];
    const folders: SkillFolderUpload[] = [];
    let total = 0;
    const extension = parsed.data.extension === true;
    const entries: Array<{ name: string; data?: string; files?: Array<{ path: string; data: string }> }> = parsed.data.extension
      ? parsed.data.files[0].files.map(({ path, data }) => ({ name: path, data }))
      : parsed.data.files;
    for (const file of entries) {
      if (file.files?.length) {
        const inner: SkillFolderUpload["files"][number][] = [];
        for (const entry of file.files) {
          if (!BASE64.test(entry.data)) return json(res, 400, { error: `${entry.path} is not base64`, code: "invalid" });
          const data = Buffer.from(entry.data, "base64");
          total += data.length;
          if (total > SKILL_UPLOAD_TOTAL_MAX_BYTES) return json(res, 413, { error: `An upload is at most ${SKILL_UPLOAD_TOTAL_MAX_BYTES / (1024 * 1024)} MB.`, code: "too-large" });
          inner.push({ path: entry.path, data });
        }
        folders.push({ name: file.name, files: inner });
        continue;
      }
      if (typeof file.data !== "string" || !BASE64.test(file.data)) return json(res, 400, { error: `${file.name} is not base64`, code: "invalid" });
      const data = Buffer.from(file.data, "base64");
      total += data.length;
      if (total > SKILL_UPLOAD_TOTAL_MAX_BYTES) return json(res, 413, { error: `An upload is at most ${SKILL_UPLOAD_TOTAL_MAX_BYTES / (1024 * 1024)} MB.`, code: "too-large" });
      files.push({ name: file.name, data });
    }
    const existing = deps.existingNames(botId);
    const items = extension ? extensionDocuments(files, existing) : readSkillUpload(files, existing);
    if (!items) return json(res, 400, { error: "Expected one folder of skill documents" });
    if (extension) {
      const folder = uploadFileName(parsed.data.files[0]!.name);
      for (const item of items) item.file = folder;
    }
    const taken = new Set(existing);
    for (const item of items) for (const skill of item.skills) taken.add(skill.name);
    for (const folder of folders) {
      const item = readSkillFolder(folder, taken);
      for (const skill of item.skills) taken.add(skill.name);
      items.push(item);
    }
    const preview = items.map(item => previewItem(item, extension));
    const refusedAny = items.some((item) => item.errors.length > 0);
    const count = items.reduce((sum, item) => sum + item.skills.length, 0);
    if (parsed.data.mode === "preview") return json(res, 200, { items: preview, ok: !refusedAny && count > 0 });
    if (refusedAny || count === 0) return json(res, 422, { error: "Nothing was added: fix or remove the files marked in the preview.", code: "refused", items: preview });
    const installed: string[] = [];
    const errors: string[] = [];
    for (const item of items) {
      for (const skill of item.skills) {
        const source = item.kind === "zip" ? `upload:${item.file}#${skill.path}` : `upload:${item.file}`;
        const result = deps.install(botId, source, skill.files, extension);
        if ("error" in result) errors.push(`${skill.name}: ${result.error}`);
        else installed.push(result.name);
      }
    }
    if (installed.length) {
      try {
        deps.audit?.(auth, req, { botId, names: installed, files: extension ? [items[0]!.file] : items.map(item => item.file), enabled: extension });
      } catch {
        // an audit row never undoes the change it records
      }
    }
    if (!installed.length) return json(res, 422, { error: errors.join("; ") || "nothing was added", code: "install", items: preview });
    return json(res, 201, { installed, errors, items: preview });
  };
}
