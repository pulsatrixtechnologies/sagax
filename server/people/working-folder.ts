// The one check of a working folder a person or their bot names: its form
// (server/bots/bot-cwd.ts: absolute, exists, is a folder) and the member
// folder rule (server/people/member-folders.ts). Every path that sets or
// changes the folder of a bot, a conversation, a group or a project calls it:
// the routes for the person asking, the bot's own proposals for the bot's
// person and the person its turn works for, and again when an open card is
// confirmed or a change is undone. working-folder.guard.test.ts fails on a
// path that sets a folder without it.
import { validateBotCwd, validateBotCwdFor, type RemoteCwdDeps } from "../bots/bot-cwd.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { speakerPrincipal, type TurnSpeaker } from "../engines/engine-access.ts";
import { threadOwner } from "../threads/thread-privacy.ts";
import { insideFolderRoots, MEMBER_FOLDER_REFUSED } from "./member-folders.ts";

export type WorkingFolderCheck =
  | { ok: true; cwd: string | null; /** checked on the bot's own computer, not this server */ remote?: true }
  | { ok: false; status: 400; error: string; code?: undefined }
  | { ok: false; status: 403; error: string; code: typeof MEMBER_FOLDER_REFUSED.code };

/** What a route answers for a folder it refuses. */
export function workingFolderRefusalBody(refused: Extract<WorkingFolderCheck, { ok: false }>): { error: string; code?: string; field?: "cwd" } {
  return refused.status === 403 ? { error: refused.error, code: refused.code, field: "cwd" } : { error: refused.error };
}

/** Whose own folders bound the choice: a member's id, null for nobody's (a
 * solo server, the operator, an organization admin), "" for a caller with no
 * person, refused. */
export type FolderPerson = string | null;

/** The conversation a bot names a folder from. `confirmed`: a person answers
 * the card (or its Undo) now, so whoever spoke last in a group no longer counts. */
export interface FolderSource { threadId: string; confirmed?: boolean }

type OwnedBot = { id: string; ownerUserId?: unknown };

export interface WorkingFolderDeps {
  /** a server several people share (Perspicax) */
  organization(): boolean;
  sessionPrincipal(auth: RequestAuth): string | undefined;
  effectiveBotOwner(bot: { ownerUserId?: unknown }): string;
  /** the bot's person is a member, not an organization admin */
  memberOwnedInOrg(bot: { ownerUserId?: unknown }): boolean;
  isOrgAdmin(principalId: string): boolean;
  memberFolderRoots(principalId: string): readonly string[];
  bot(id: string): OwnedBot | null | undefined;
  botByThread(threadId: string): OwnedBot | null | undefined;
  taskByThread(botId: string, threadId: string): { ownerPrincipalId?: string } | null | undefined;
  turnSpeaker(threadId: string): TurnSpeaker | undefined;
}

export interface WorkingFolderRule {
  /** the person making this request */
  forRequest(auth: RequestAuth, input: unknown): WorkingFolderCheck;
  /** the same, for a bot that may work on its person's connected computer */
  forRequestOn(auth: RequestAuth, input: unknown, remote: RemoteCwdDeps): Promise<WorkingFolderCheck>;
  /** a bot's own act: the bot's person, and the person the turn works for */
  forBot(botId: string, input: unknown, source: FolderSource): WorkingFolderCheck;
  /** the person a new bot will belong to */
  forOwner(bot: { ownerUserId?: unknown }, input: unknown): WorkingFolderCheck;
}

export function createWorkingFolderRule(deps: WorkingFolderDeps): WorkingFolderRule {
  const requestPerson = (auth: RequestAuth): FolderPerson =>
    !deps.organization() || auth.kind === "loopback" || auth.scopes.includes("admin") ? null : deps.sessionPrincipal(auth) ?? "";
  const ownerPerson = (bot: { ownerUserId?: unknown }): FolderPerson =>
    deps.memberOwnedInOrg(bot) ? deps.effectiveBotOwner(bot) : null;

  /** The person a bot's turn works for: who spoke, else whose conversation it is. */
  function turnPerson(source: FolderSource): FolderPerson {
    const direct = deps.botByThread(source.threadId);
    const conversation = direct ? threadOwner(deps.taskByThread(direct.id, source.threadId), deps.effectiveBotOwner(direct)) : undefined;
    if (source.confirmed && conversation === undefined) return null;
    const speaker = source.confirmed ? undefined : deps.turnSpeaker(source.threadId);
    const from = speaker?.origin === "peer" && speaker.fromBotId ? deps.bot(speaker.fromBotId) : undefined;
    const spoke = speaker ? speakerPrincipal(speaker, direct ? deps.effectiveBotOwner(direct) : "", from ? deps.effectiveBotOwner(from) : undefined) : "";
    const person = (spoke || conversation || "").trim().toLowerCase();
    return person && deps.isOrgAdmin(person) ? null : person;
  }

  function judge(checked: ReturnType<typeof validateBotCwd>, people: readonly FolderPerson[]): WorkingFolderCheck {
    if (!checked.ok) return { ok: false, status: 400, error: checked.error };
    // a folder of the bot's own computer is checked there, never here
    if (checked.remote || checked.cwd === null) return checked;
    const folder = checked.cwd;
    return people.every((person) => person === null || (person !== "" && insideFolderRoots(folder, deps.memberFolderRoots(person))))
      ? checked
      : { ok: false, status: 403, ...MEMBER_FOLDER_REFUSED };
  }

  return {
    forRequest: (auth, input) => judge(validateBotCwd(input), [requestPerson(auth)]),
    forRequestOn: async (auth, input, remote) => judge(await validateBotCwdFor(input, remote), [requestPerson(auth)]),
    forBot: (botId, input, source) => {
      if (!deps.organization()) return judge(validateBotCwd(input), []);
      const bot = deps.bot(botId);
      return judge(validateBotCwd(input), [bot ? ownerPerson(bot) : "", turnPerson(source)]);
    },
    forOwner: (bot, input) => judge(validateBotCwd(input), [ownerPerson(bot)]),
  };
}
