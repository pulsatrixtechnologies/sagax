// attach-file and vm-exec for internal session routes (#1383).
import { ATTACHMENTS_DIR, deleteAttachment } from "../attachments/attachments.ts";
import { attachAnyReadable, botAttachmentMaxBytes, fileFullAccessGives, saveBotAttachment, saveBotAttachmentBytes, type SaveBotAttachmentInput } from "../bots/bot-attachment.ts";
import type { Message } from "../store.ts";
import { createAttachmentDelivery } from "../bots/attachment-delivery.ts";
import { VM_WORKSPACE_GUEST } from "../computer/container-computer.ts";
import type { InternalRouteContext } from "./internal-route.ts";
import type { InternalSessionsBot, InternalSessionsDeps } from "./internal-sessions-types.ts";
import { PASS } from "./table.ts";

/** Cap on attach_file calls per automated turn (person-direct turns are uncapped). */
const MAX_ATTACHED_FILES_PER_TURN = 10;

export async function handleInternalSessionsFiles(
  deps: InternalSessionsDeps,
  ctx: InternalRouteContext,
  internalSender: InternalSessionsBot,
): Promise<typeof PASS | void> {
  const { res, path, method, json, capability, readBody } = ctx;
  if (method === "POST" && path === "/api/internal/attach-file") {
    const from = internalSender;
    const threadId = capability.threadId;
    const conversation = deps.ownsThread(from.id, threadId);
    if (!conversation) return json(res, 403, { error: "source conversation does not belong to sender" });
    const body = await readBody();
    let requestedPath = typeof body.path === "string" ? body.path : "";
    const requestedName = typeof body.name === "string" ? body.name : undefined;
    try {
      const vm = await deps.attachmentVm(capability);
      const max = deps.personDirectTurn(from, threadId) ? Number.POSITIVE_INFINITY : MAX_ATTACHED_FILES_PER_TURN;
      const source = {
        name: requestedName,
        // The attachment store is never a source.
        roots: deps.messageFileRoots(from.id, threadId).filter((root) => root !== ATTACHMENTS_DIR),
        // a project's folder stays its person's (M-20261216-012)
        closedProjects: deps.closedProjectsForThread(from.id, threadId, [deps.turnSpeaker(threadId)]),
        ...(vm ? { guest: { root: VM_WORKSPACE_GUEST, host: vm.workspaceDir } } : {}),
        ...(capability.deliversSavedFiles && capability.turnStartedAt !== undefined
          ? { savedThisTurn: { since: capability.turnStartedAt, refuse: [deps.dataDir()] } }
          : {}),
        ...(attachAnyReadable({
          anyReadableFiles: capability.anyReadableFiles,
          deliversSavedFiles: capability.deliversSavedFiles,
          guest: Boolean(vm),
        })
          ? { anyReadable: { refuse: [deps.dataDir()] } }
          : {}),
      };
      // in a turn something from outside woke, a file only Full access gives asks the person first, by its real path [D-20261226-003]
      const outside = await fileFullAccessGives({ path: requestedPath, ...source });
      if (outside !== null) {
        const answer = await ctx.reachOut?.({ path: outside, ...(requestedName ? { name: requestedName } : {}) });
        if (answer === "allowed") requestedPath = outside;
        else if (answer) return json(res, answer.status, answer.body);
      }
      const save = async (progress: Pick<SaveBotAttachmentInput, "onStart" | "onBytes">) => {
        try {
          return await saveBotAttachment({ path: requestedPath, ...source, ...progress });
        } catch (error) {
          // #5138: the connector may have saved the file in the person's own place.
          const { status, code } = error as { status?: unknown; code?: unknown };
          if (!deps.personPlaceFile || !(status === 404 || code === "outside_workspace")) throw error;
          const placed = await deps.personPlaceFile(capability, requestedPath, botAttachmentMaxBytes);
          if (!placed) throw error;
          return saveBotAttachmentBytes({ fileName: placed.name, bytes: placed.bytes, onStart: progress.onStart, ...(requestedName ? { name: requestedName } : {}) });
        }
      };
      const active = () => deps.isActive({ ...capability, ...(vm ? { localVmTarget: vm } : {}) }) &&
        deps.ownsThread(from.id, threadId) !== null;
      const discard = (saved: Awaited<ReturnType<typeof save>>) => deleteAttachment(saved.attachment.path);
      const append = (patch: Pick<Message, "text" | "attachmentDelivery" | "attachments">) =>
        deps.appendMessage(threadId, {
          role: "bot", kind: "text", ...patch,
          ...(conversation.group ? { from: { botId: from.id, name: from.name, color: from.color } } : {}),
        }) as { id: string };
      const person = deps.isPerspicax() ? deps.turnSpeaker(threadId) ?? deps.vaultPrincipal(threadId) ?? "" : deps.localPrincipalId();
      const principal = person.trim().toLowerCase();
      const outcome = await createAttachmentDelivery({
        name: requestedName?.trim() || requestedPath,
        threadId,
        principal,
        turn: capability, max, append, save, active, discard,
        words: (state) => deps.attachmentWords(principal, state),
        patch: (id, change) => {
          if (!deps.patchAttachment(threadId, id, change) && change.attachments) throw Object.assign(new Error("The delivery message is gone."), { status: 410 });
        },
      })();
      if (outcome.status === "limit") {
        return json(res, 429, { error: `You already attached ${MAX_ATTACHED_FILES_PER_TURN} files this turn. Put the rest in one document or archive summary instead.` });
      }
      if (outcome.status === "ended") {
        return json(res, 409, { error: "This turn ended before the file could be attached." });
      }
      const { saved } = outcome;
      const label = saved.attachment.kind === "file"
        ? saved.attachment.name
        : (requestedName?.trim() || requestedPath.split(/[\\/]/).at(-1) || "image");
      return json(res, 200, { ok: true, name: label, bytes: saved.bytes });
    } catch (error) {
      const status = typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : 500;
      const message = status === 404
        ? `No file was found at ${requestedPath}. Pass the exact path of a file in your working folder, under /home/cua/workspace, or in the person's computer or server environment.`
        : error instanceof Error ? error.message : "could not attach that file";
      return json(res, status, { error: message });
    }
  }
  if (method === "POST" && path === "/api/internal/vm-exec") {
    const threadId = capability.threadId;
    if (!deps.ownsThread(internalSender.id, threadId)) {
      return json(res, 403, { error: "source conversation does not belong to sender" });
    }
    const body = await readBody();
    // Only the desktop this thread has claimed for the running turn; a bot
    // without one has nothing to run a command in.
    try {
      const vm = await deps.attachmentVm(capability);
      if (!vm) return json(res, 409, { error: "You have no Local VM desktop in this turn, so there is nowhere to run a command." });
      const runtime = await deps.containerRuntime();
      deps.requireActive(capability);
      if (!runtime || !deps.isActive({ ...capability, localVmTarget: vm }) ||
          deps.computerHeld(internalSender.id)) {
        return json(res, 409, { error: "The Local VM is no longer available to this turn." });
      }
      const result = await deps.containerExec(vm, typeof body.command === "string" ? body.command : "", {
        runtime,
        timeoutSeconds: typeof body.timeout_seconds === "number" ? body.timeout_seconds : undefined,
        commandVariables: deps.commandVariables(capability.botId, threadId, capability.generation),
      });
      deps.touchVmIdle(vm);
      return json(res, 200, result);
    } catch (error) {
      const status = typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : 500;
      return json(res, status, { error: error instanceof Error ? error.message : "could not run the command" });
    }
  }
  return PASS;
}
