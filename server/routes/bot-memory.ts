// The bot-memory family, extracted from server/index.ts's inline routes
// into the route table (server/routes/README.md). The table runs after the
// auth gate; scope rules stay keyed by path in server/auth/request-auth.ts.
//
// The files already belong to the person (plain markdown in the bot's
// workspace). server/memory/memory-store.ts decides which paths can be reached
// and refuses a save whose expectedHash no longer matches the file;
// server/memory/memory-journal.ts records every change made here so it can be
// read back and reverted. Reads never create the workspace — a bot that
// has not run yet simply has nothing to show. 2026-10-26: a signed-in
// session reaches them (request-auth.ts) and `mayEdit` keeps them to the
// Soul edit's gate: the bot's owner (or an edit grant) or an admin.
import { z } from "zod";
import type { ServerResponse } from "node:http";

import { json } from "../harness/http.ts";
import {
  MEMORY_INDEX,
  MemoryStoreError,
  memoryCapacity,
  memoryOverview,
  openMemoryLocation,
  parseMemoryPath,
  readMemoryDoc,
} from "../memory/memory-store.ts";
import {
  flushMemoryJournal,
  journalMemoryDelete,
  journalMemoryWrite,
  readMemoryJournal,
  revertMemoryChange,
  type MemoryJournalEntry,
} from "../memory/memory-journal.ts";
import { upkeepEnabled, type MemoryUpkeep } from "../memory/memory-upkeep.ts";
import { listLearnedFacts, removeLearned } from "../profiles/profile-learned.ts";
import type { AboutMeOwner } from "../profiles/person-about-me.ts";
import { ABOUT_ME_MAX } from "../people/person-settings.ts";
import { secretValue } from "../backup/workspace-backup-policy.ts";
import { MEMORY_FILE_MAX_BYTES } from "../workspace/workspace.ts";
import { writeWorkspaceBytes } from "../workspace/workspace-manage.ts";
import { botImportAttachmentPath, botImportNotePath, vaultTextHoldsSecret, VAULT_LIMITS } from "../../shared/obsidian-import.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { BOT_ACT_ROUTE_HEADER } from "./remote-session-files.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface BotMemoryRouteDeps {
  source?: ReturnType<typeof import("../memory/notebook-wiring.ts").wireNotebook>;
  /** The bot record for an id, or nothing when there is none. */
  bot(id: string): { id: string; memoryUpkeep?: boolean } | null | undefined;
  /** The task a thread belongs to; its title names the chat in a journal row. */
  taskByThread(botId: string, threadId: string): { title?: string } | undefined;
  upkeep: Pick<MemoryUpkeep, "status" | "tidy">;
  /** Recall by meaning for this bot (server/recall/semantic-index.ts): the
   * encoder and how many passages are indexed. Absent: not offered. */
  semantic?(botId: string): unknown;
  /** #3424: whose About me a request reads and writes. `{ person: null }` is
   * the server's profile (the operator's), `{ person: id }` a signed-in
   * person's own on an organization server, null a session with no person
   * behind it. Absent: always the server's profile (a personal server). */
  aboutMeOwner?(auth: RequestAuth): AboutMeOwner | null;
  aboutMe(owner: AboutMeOwner): string;
  saveAboutMe(owner: AboutMeOwner, text: string): void;
  /** On an OMB Cloud home (server/lending-memory.ts), absent elsewhere:
   * - `needed`: when this bot's memory was changed where the owner did not
   *   write, which files changed and a token for exactly what is there now;
   * - `accept`: the owner accepts it exactly as the token describes (false
   *   when it changed since);
   * - `owner`: whether a request comes from one of the owner's own devices,
   *   the only place a review may come from. */
  lendingReview?: {
    needed(botId: string): { token: string; changed: string[] } | null;
    accept(botId: string, token: string): boolean;
    owner(auth: RequestAuth): boolean;
  };
  /** Wraps a write this panel makes, so a Cloud home can tell the owner's
   * own edits from changes made elsewhere. Absent: the write just runs. */
  ownersWrite?: <T>(auth: RequestAuth, botId: string, write: () => T) => T;
  /** Who may read and change this bot's memory; absent: anyone the auth
   * gate let through. */
  mayEdit?(auth: RequestAuth, botId: string): boolean;
}

export const IMPORT_BATCH_MAX = 200;
export const IMPORT_BODY_MAX_BYTES = 16 * 1024 * 1024;
const IMPORT_BODY = z.object({
  notes: z.array(z.object({ path: z.string().min(1).max(260), text: z.string() })).max(IMPORT_BATCH_MAX).default([]),
  attachments: z.array(z.object({ path: z.string().min(1).max(400), data: z.string() })).max(IMPORT_BATCH_MAX).default([]),
  conflict: z.enum(["skip", "rename", "overwrite"]).default("skip"),
}).refine((body) => body.notes.length + body.attachments.length <= IMPORT_BATCH_MAX);

export type ImportResultStatus = "written" | "unchanged" | "skipped" | "refused";
export interface ImportResult {
  path: string;
  status: ImportResultStatus;
  reason?: "unsafe_path" | "secret" | "too_large" | "exists" | "invalid";
}

/** One batch of an import into a bot's memory: the notes, then the attachments. */
export function importIntoBotMemory(
  botId: string,
  notes: Array<{ path: string; text: string }>,
  attachments: Array<{ path: string; data: string }>,
  conflict: "skip" | "rename" | "overwrite",
  via: string,
): ImportResult[] {
  const results: ImportResult[] = [];
  for (const note of notes) {
    if (!botImportNotePath(note.path)) { results.push({ path: note.path, status: "refused", reason: "unsafe_path" }); continue; }
    if (Buffer.byteLength(note.text, "utf8") > MEMORY_FILE_MAX_BYTES) { results.push({ path: note.path, status: "refused", reason: "too_large" }); continue; }
    if (vaultTextHoldsSecret(note.text) || secretValue(note.text)) { results.push({ path: note.path, status: "refused", reason: "secret" }); continue; }
    try {
      const current = readMemoryDoc(botId, note.path);
      if (current.exists && current.text === note.text) { results.push({ path: note.path, status: "unchanged" }); continue; }
      if (current.exists && conflict !== "overwrite") { results.push({ path: note.path, status: "skipped", reason: "exists" }); continue; }
      journalMemoryWrite(botId, note.path, note.text, { actor: "import", via });
      results.push({ path: note.path, status: "written" });
    } catch (error) {
      if (!(error instanceof MemoryStoreError)) throw error;
      results.push({ path: note.path, status: "refused", reason: error.code === "too-large" ? "too_large" : error.code === "path" ? "unsafe_path" : "invalid" });
    }
  }
  for (const attachment of attachments) {
    if (!botImportAttachmentPath(attachment.path)) { results.push({ path: attachment.path, status: "refused", reason: "unsafe_path" }); continue; }
    const bytes = Buffer.from(attachment.data, "base64");
    if (bytes.length > VAULT_LIMITS.attachmentBytes) { results.push({ path: attachment.path, status: "refused", reason: "too_large" }); continue; }
    const written = writeWorkspaceBytes(botId, attachment.path, bytes, { overwrite: conflict === "overwrite" });
    if (written.ok) results.push({ path: attachment.path, status: "written" });
    else if (written.code === "exists") results.push({ path: attachment.path, status: "unchanged" });
    else results.push({ path: attachment.path, status: "refused", reason: written.code === "too-large" ? "too_large" : "invalid" });
  }
  return results;
}

export function createBotMemoryRoutes(deps: BotMemoryRouteDeps): RouteHandler {
  /** A store refusal is a client error with a status of its own (400 path,
   * 409 conflict, 413 too large); a 409 also carries what is on disk now so
   * the editor can show the bot's version instead of guessing. Anything else
   * is a real failure and goes to the handler's catch-all. */
  function replyMemoryError(res: ServerResponse, error: unknown) {
    if (!(error instanceof MemoryStoreError)) throw error;
    if (error.code === "conflict") {
      return json(res, error.status, { error: error.message, code: error.code, currentHash: error.currentHash, current: error.current });
    }
    return json(res, error.status, { error: error.message, code: error.code });
  }

  /** The journal row as the panel shows it: the full prior text stays on
   * the server (a revert needs it there, the list does not), and the thread
   * id becomes the chat title people recognise. */
  function journalEntryForClient(botId: string, entry: MemoryJournalEntry) {
    const { before: _before, ...visible } = entry;
    const threadTitle = entry.threadId ? deps.taskByThread(botId, entry.threadId)?.title : undefined;
    return threadTitle ? { ...visible, threadTitle } : visible;
  }

  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    /** scratch for route matches, shared by every `path.match` below */
    let m: RegExpMatchArray | null = null;
    const write = <T>(botId: string, change: () => T): T => deps.ownersWrite ? deps.ownersWrite(auth, botId, change) : change();
    // 2026-10-29: a bot's sagax_settings replays these routes as the person
    // (server/settings-actions.ts): the journal says the person, via a bot
    const via = (screen: string) => req.headers[BOT_ACT_ROUTE_HEADER] !== undefined ? "bot" : screen;
    const gate = path.match(/^\/api\/bots\/([\w-]+)\/memory(?:\/|$)/);
    if (gate && deps.mayEdit && deps.bot(gate[1]) && !deps.mayEdit(auth, gate[1])) {
      return json(res, 403, { error: "forbidden: only this bot's owner or an admin can read or change its memory", code: "bot_memory_owner_only" });
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory$/);
    if (m && method === "GET") {
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      try {
        const overview = memoryOverview(m[1]);
        // `text` and `truncated` ride along one release for clients of the
        // old whole-file shape; the panel reads the file through /memory/file
        const review = deps.lendingReview?.needed(m[1]);
        return json(res, 200, { ...overview, text: readMemoryDoc(m[1], MEMORY_INDEX).text, truncated: overview.index.truncated,
          ...(review ? { lendingReview: review } : {}) });
      } catch (error) {
        return replyMemoryError(res, error);
      }
    }
    if (m && method === "PUT") {
      // The pre-panel whole-file write, kept one release: no hash check, so
      // it can still overwrite a note the bot just wrote — journaled as the
      // person's so at least the journal can undo it.
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z.object({ text: z.string() }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "text must be a string" });
      try {
        const botId = m[1];
        const { doc } = write(botId, () => journalMemoryWrite(botId, MEMORY_INDEX, parsed.data.text, { actor: "person", via: "api" }));
        return json(res, 200, { ok: true, hash: doc.hash, truncated: memoryCapacity(doc.text).truncated });
      } catch (error) {
        // the old route answered 400 for an oversized body; keep that for
        // its callers while the new route says 413
        if (error instanceof MemoryStoreError && error.code === "too-large") return json(res, 400, { error: error.message });
        return replyMemoryError(res, error);
      }
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/source$/);
    if (m && (method === "GET" || method === "PUT") && deps.source) {
      const input = method === "PUT" ? z.object({ external: z.boolean() }).strict().safeParse(await readBody(req)) : null;
      if (input && !input.success) return json(res, 400, { error: "Choose a memory source." });
      const choice = await deps.source(auth, m[1]!, input?.data.external);
      return choice ? json(res, 200, choice) : json(res, 403, { error: "Only the owner can choose a notebook." });
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/reviewed$/);
    if (m && method === "POST" && deps.lendingReview) {
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      if (!deps.lendingReview.owner(auth)) {
        return json(res, 403, { error: "Only the owner of this Cloud can review this bot's memory, from one of their own devices." });
      }
      // Bound to what the owner was shown: the token names the files exactly
      // as the panel read them. Anything changed since is shown again.
      const parsed = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "token is required: the lendingReview token the Memory panel was shown" });
      if (!deps.lendingReview.accept(m[1], parsed.data.token)) {
        return json(res, 409, { error: "This bot's memory changed since you looked. Review it again.", code: "changed",
          lendingReview: deps.lendingReview.needed(m[1]) });
      }
      return json(res, 200, { ok: true, lendingReview: false });
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/file$/);
    if (m && method === "GET") {
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      try {
        return json(res, 200, readMemoryDoc(m[1], url.searchParams.get("path") ?? MEMORY_INDEX));
      } catch (error) {
        return replyMemoryError(res, error);
      }
    }
    if (m && method === "PUT") {
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z
        .object({ path: z.string().default(MEMORY_INDEX), text: z.string(), expectedHash: z.string().optional() })
        .safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "text must be a string; path and expectedHash are optional strings" });
      try {
        const botId = m[1];
        const { doc, entry } = write(botId, () => journalMemoryWrite(botId, parsed.data.path, parsed.data.text, {
          actor: "person",
          via: via("ui"),
          expectedHash: parsed.data.expectedHash,
        }));
        return json(res, 200, { ok: true, ...doc, entry: entry ? journalEntryForClient(m[1], entry) : null, overview: memoryOverview(m[1]) });
      } catch (error) {
        return replyMemoryError(res, error);
      }
    }
    if (m && method === "DELETE") {
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const file = url.searchParams.get("path") ?? "";
      try {
        const botId = m[1];
        const expectedHash = url.searchParams.get("expectedHash");
        const entry = write(botId, () => {
          // A quick undo only has the version the person opened.
          if (expectedHash !== null) {
            const current = readMemoryDoc(botId, file);
            if (!current.exists || current.hash !== expectedHash) {
              throw new MemoryStoreError("conflict", 409, "The file changed since it was opened.", {
                currentHash: current.hash, current: current.text,
              });
            }
          }
          return journalMemoryDelete(botId, file, { actor: "person", via: via("ui") });
        });
        return json(res, 200, { ok: true, path: file, entry: entry ? journalEntryForClient(m[1], entry) : null, overview: memoryOverview(m[1]) });
      } catch (error) {
        return replyMemoryError(res, error);
      }
    }
    // 2026-10-29: rename a topic file (memory/<topic>.md): the text written
    // under the new name, the old one removed, both journaled (each one
    // undoable); never onto a file that already holds text
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/rename$/);
    if (m && method === "POST") {
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z.object({ from: z.string().min(1).max(200), to: z.string().min(1).max(200), expectedHash: z.string().optional() }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "send { from, to }: two memory/<topic>.md paths" });
      const { from, to, expectedHash } = parsed.data;
      if (from === to) return json(res, 400, { error: "from and to are the same file" });
      try {
        const botId = m[1];
        if (parseMemoryPath(from).kind !== "topic" || parseMemoryPath(to).kind !== "topic") return json(res, 400, { error: "only a topic file (memory/<topic>.md) is renamed" });
        const source = readMemoryDoc(botId, from);
        if (!source.exists) return json(res, 404, { error: `no such memory file: ${from}` });
        if (expectedHash && expectedHash !== source.hash) return json(res, 409, { error: "the file changed since it was read", code: "conflict", currentHash: source.hash });
        if (readMemoryDoc(botId, to).exists) return json(res, 409, { error: `${to} already exists: choose another name, or merge them by hand`, code: "exists" });
        const entries = write(botId, () => {
          const written = journalMemoryWrite(botId, to, source.text, { actor: "person", via: via("ui") });
          const removed = journalMemoryDelete(botId, from, { actor: "person", via: via("ui") });
          return [written.entry, removed].filter((entry): entry is MemoryJournalEntry => entry !== null);
        });
        return json(res, 200, { ok: true, from, to, entries: entries.map((entry) => journalEntryForClient(botId, entry)), overview: memoryOverview(botId) });
      } catch (error) {
        return replyMemoryError(res, error);
      }
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/journal$/);
    if (m && method === "GET") {
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      // the row a save queued a moment ago may not have reached disk yet
      await flushMemoryJournal(m[1]);
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50));
      const botId = m[1];
      return json(res, 200, { entries: readMemoryJournal(botId, limit).map((entry) => journalEntryForClient(botId, entry)) });
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/journal\/([\w-]+)\/revert$/);
    if (m && method === "POST") {
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      await flushMemoryJournal(m[1]);
      const botId = m[1], changeId = m[2];
      const result = write(botId, () => revertMemoryChange(botId, changeId));
      if (!result.ok) return json(res, result.status, { error: result.error });
      return json(res, 200, { ok: true, ...result.doc, entry: result.entry ? journalEntryForClient(m[1], result.entry) : null, overview: memoryOverview(m[1]) });
    }
    // What upkeep learned about the person is shared through About me: the
    // caller's own (#3424), never another person's.
    const learnedRoute = path === "/api/profile/learned" || path === "/api/me/about-me" ? path : null;
    m = path.match(/^\/api\/profile\/learned\/([\w-]+)\/remove$/);
    if ((learnedRoute && (method === "GET" || (method === "PUT" && learnedRoute === "/api/me/about-me"))) || (m && method === "POST")) {
      const owner = deps.aboutMeOwner ? deps.aboutMeOwner(auth) : { person: null };
      if (!owner) return json(res, 403, { error: "About me belongs to a signed-in person." });
      if (learnedRoute === "/api/profile/learned") return json(res, 200, { learned: listLearnedFacts(owner.person) });
      if (learnedRoute === "/api/me/about-me" && method === "GET") return json(res, 200, { aboutMe: deps.aboutMe(owner) });
      if (learnedRoute === "/api/me/about-me") {
        const parsed = z.object({ aboutMe: z.string().max(ABOUT_ME_MAX) }).safeParse(await readBody(req));
        if (!parsed.success) return json(res, 400, { error: `aboutMe is text of at most ${ABOUT_ME_MAX} characters.` });
        deps.saveAboutMe(owner, parsed.data.aboutMe);
        return json(res, 200, { ok: true, aboutMe: deps.aboutMe(owner) });
      }
      const removed = removeLearned(m![1]!, deps.aboutMe(owner), (text) => deps.saveAboutMe(owner, text), owner.person);
      if (!removed) return json(res, 404, { error: "That fact was already removed." });
      return json(res, 200, { ok: true, aboutMe: deps.aboutMe(owner), learned: listLearnedFacts(owner.person) });
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/upkeep$/);
    if (m && method === "GET") {
      const bot = deps.bot(m[1]);
      if (!bot) return json(res, 404, { error: "no such bot" });
      return json(res, 200, { enabled: upkeepEnabled(bot), ...deps.upkeep.status(bot.id) });
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/semantic$/);
    if (m && method === "GET") {
      if (!deps.bot(m[1]) || !deps.semantic) return json(res, 404, { error: "no such bot" });
      return json(res, 200, deps.semantic(m[1]));
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/tidy$/);
    if (m && method === "POST") {
      const bot = deps.bot(m[1]);
      if (!bot) return json(res, 404, { error: "no such bot" });
      if (!upkeepEnabled(bot)) return json(res, 409, { error: "Switch on Memory upkeep for this bot first." });
      const report = await deps.upkeep.tidy(bot.id);
      await flushMemoryJournal(bot.id);
      return json(res, 200, { report, overview: memoryOverview(bot.id) });
    }
    // 2026-11-03: an Obsidian vault imported from Tools > Memory (shared/obsidian-import.ts).
    // The page plans it and sends it in batches; every note and attachment
    // is checked here again (its path, its size, a secret in it), written
    // as the import's own journal row (undoable like any change) and an
    // unchanged one is left alone, so a batch sent twice writes nothing twice.
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/import$/);
    if (m && method === "POST") {
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = IMPORT_BODY.safeParse(await readBody(req, IMPORT_BODY_MAX_BYTES).catch(() => null));
      if (!parsed.success) return json(res, 400, { error: `send { notes: [{ path, text }], attachments: [{ path, data }], conflict }: at most ${IMPORT_BATCH_MAX} files and ${Math.round(IMPORT_BODY_MAX_BYTES / (1024 * 1024))} MB a batch` });
      const botId = m[1];
      const { notes, attachments, conflict } = parsed.data;
      const results = write(botId, () => importIntoBotMemory(botId, notes, attachments, conflict, via("import")));
      await flushMemoryJournal(botId);
      return json(res, 200, { ok: true, results, overview: memoryOverview(botId) });
    }
    m = path.match(/^\/api\/bots\/([\w-]+)\/memory\/open$/);
    if (m && method === "POST") {
      if (!deps.bot(m[1])) return json(res, 404, { error: "no such bot" });
      const parsed = z.object({ target: z.enum(["obsidian", "folder"]) }).safeParse(await readBody(req));
      if (!parsed.success) return json(res, 400, { error: "target must be obsidian or folder" });
      // The folder is on this machine's disk; opening it only makes sense
      // from this machine. A paired phone or a remote browser gets the path
      // to open by hand instead.
      const workspacePath = memoryOverview(m[1]).workspacePath;
      if (auth.kind !== "loopback") {
        return json(res, 403, { error: `This only works on the computer running Sagax. The memory folder there is ${workspacePath}`, workspacePath });
      }
      const opened = await openMemoryLocation(m[1], parsed.data.target);
      if (!opened.ok) return json(res, 500, { error: opened.error, workspacePath: opened.workspacePath });
      return json(res, 200, opened);
    }
    return PASS;
  };
}
