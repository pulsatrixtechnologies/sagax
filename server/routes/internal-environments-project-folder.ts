// The project folder that follows a bot, on the shared_computer route
// (#9624, server/computer/project-folder.ts). The bot names it once with
// action project_folder; after that the route brings the computer in step
// before a file action or a command, saves after them, and tells the bot in
// the tool result what moved.
import type { CopyComputerRequest } from "../computer/copy-between-computers.ts";
import {
  declareProjectFolder, followProjectFolder, hasProjectFolder, projectFolderDir, recordProjectWrite, withProjectFolder, type LentComputer,
} from "../computer/project-folder.ts";
import { speakingPerson } from "../computer/user-computers.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import type { InternalCapabilityView } from "./internal-route.ts";
import { lentComputers, type InternalEnvironmentsDeps } from "./internal-environments-handlers.ts";

const FOLLOWED = new Set(["list_files", "read_file", "write_file", "run_command"]);

export interface ProjectOperation {
  computer_id: string;
  action: string;
  folder_id?: string;
  path?: string;
  content?: string;
  encoding?: string;
  /** project_folder: which project, when the folder's name does not say. */
  name?: string;
}

export interface ProjectFolderCall {
  principal: string | null;
  operation: ProjectOperation;
  request: CopyComputerRequest;
  active: () => boolean;
  beforeWrite: (path: string) => Promise<void>;
  /** The action the bot asked for. */
  run: () => Promise<unknown>;
}

/** Whose project this is: the person the turn speaks for, as for the computer. */
function person(deps: InternalEnvironmentsDeps, capability: InternalCapabilityView, principal: string | null): string | null {
  // A confidential conversation's files stay in it: nothing is saved for others to restore.
  if (deps.isConfidentialThread(capability.threadId)) return null;
  if (!deps.isPerspicax()) return principal;
  const { speaker, context } = deps.userComputerSpeaking(principal, capability);
  return speakingPerson(speaker as TurnSpeaker | undefined, context as Parameters<typeof speakingPerson>[1]);
}

const withNotes = (result: unknown, notes: string[]) => {
  if (!notes.length) return result;
  const content = (result as { content?: unknown } | null)?.content;
  const note = { type: "text", text: [...new Set(notes)].join("\n") };
  return Array.isArray(content) ? { ...(result as object), content: [...content, note] } : { content: [{ type: "text", text: JSON.stringify(result) }, note] };
};

export async function runWithProjectFolder(
  deps: InternalEnvironmentsDeps, capability: InternalCapabilityView, call: ProjectFolderCall,
): Promise<unknown> {
  const { operation } = call;
  const declaring = operation.action === "project_folder";
  const who = declaring || FOLLOWED.has(operation.action) ? person(deps, capability, call.principal) : null;
  if (!who) {
    if (declaring) throw Object.assign(new Error("A project folder follows only in the person's own conversation that is not confidential."), { status: 403 });
    return call.run();
  }
  const dir = projectFolderDir(deps.dataDir(), who, capability.botId);
  // A bot with no project folder works exactly as before.
  if (!declaring && !hasProjectFolder(dir)) return call.run();
  let computers: LentComputer[] = [];
  try { computers = lentComputers(deps, capability) as LentComputer[]; }
  catch { /* nothing connected: the action itself says so */ }
  return withProjectFolder(dir, async () => {
    const notes: string[] = [];
    const follow = async (again: boolean) => {
      try {
        notes.push(...await followProjectFolder({
          dir, computers, computerId: operation.computer_id, turn: capability.generation, again,
          request: call.request, active: call.active, beforeWrite: call.beforeWrite,
        }));
      } catch (error) {
        notes.push(`Project folder: not fully in step yet (${(error as Error).message}). It is tried again at the next action on this computer.`);
      }
    };
    if (declaring) {
      const computer = computers.find((entry) => entry.id === operation.computer_id);
      if (!computer || !operation.folder_id) throw Object.assign(new Error("Name a connected computer_id and a folder_id from list_shared_computers."), { status: 400 });
      try { declareProjectFolder(dir, computer, operation.folder_id, operation.path ?? "", operation.name); }
      catch (error) { throw Object.assign(error as Error, { status: 400 }); }
      await follow(true);
      return withNotes({ content: [{ type: "text", text: "This is your project folder now. It follows you to the person's other computers." }] }, notes);
    }
    await follow(false);
    const result = await call.run();
    const refused = (result as { isError?: unknown } | null)?.isError === true;
    if (operation.action === "run_command") await follow(true);
    else if (operation.action === "write_file" && !refused && operation.folder_id && operation.path && typeof operation.content === "string") {
      recordProjectWrite(dir, operation.computer_id, operation.folder_id, operation.path, Buffer.from(operation.content, operation.encoding === "base64" ? "base64" : "utf8"));
    }
    return withNotes(result, notes);
  });
}
