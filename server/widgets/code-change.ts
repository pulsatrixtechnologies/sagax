import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, constants, fstatSync, openSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { CODE_CHANGE_ACTION, CODE_CHANGE_MAX_BYTES, CODE_CHANGE_PRESENTATION, parseCodeChangeInput } from "../../shared/widget-code-change.ts";
import { codeLanguageLabel } from "../../shared/code-language.ts";
import { parseWidgetInput, WIDGET_LIMITS, type WidgetRoot } from "../../shared/widget.ts";
import { readAtRestSync } from "../encryption/content-at-rest.ts";
import { redactSecretsInText } from "../redact.ts";
import { credentialLocation, sensitiveEnvironmentPath } from "../safety/sensitive-path.ts";
import type { Message } from "../store.ts";
import { normaliseWorkspacePath, resolveWorkspaceFile, WorkspacePathError } from "../workspace/workspace-files.ts";
import type { AgentCardResult, AgentCardStore } from "./chat-card-types.ts";
import { codeChangeDiff } from "./code-change-diff.ts";

export interface CodeChangeScope {
  principal: string;
  root: string;
  refuse?(path: string): boolean;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const changed = () => new WorkspacePathError("The target file changed. Ask the bot to prepare a fresh proposal.", 409);
const unavailable = "This conversation has no accessible project folder for a code change.";
const identity = (file: { dev: bigint; ino: bigint }) => `${file.dev}:${file.ino}`;

function checkFile(scope: CodeChangeScope, input: unknown) {
  const path = normaliseWorkspacePath(input);
  if (/[\r\n\t"]/.test(path) || sensitiveEnvironmentPath(path)) {
    throw new WorkspacePathError("Choose a regular source file in the project's folder.");
  }
  const file = resolveWorkspaceFile("", path, { root: scope.root });
  const root = realpathSync(scope.root);
  const absolute = realpathSync(file.absolute);
  if (file.stat.nlink !== 1 || sensitiveEnvironmentPath(relative(root, absolute)) ||
      credentialLocation(absolute) || scope.refuse?.(absolute)) {
    throw new WorkspacePathError("That file is outside the permitted project files.", 403);
  }
  const target = hash(JSON.stringify([scope.principal, absolute, identity(statSync(root, { bigint: true })), identity(statSync(dirname(absolute), { bigint: true }))]));
  return { ...file, absolute, target, stat: statSync(absolute, { bigint: true }) };
}

function readFile(file: ReturnType<typeof checkFile>): string {
  const fd = openSync(file.absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || identity(stat) !== identity(file.stat)) throw changed();
    if (stat.size > CODE_CHANGE_MAX_BYTES * 2) {
      throw new WorkspacePathError("The file is too large to review as a code change.");
    }
    const bytes = readAtRestSync(file.absolute, fd);
    if (bytes.length > CODE_CHANGE_MAX_BYTES || bytes.includes(0)) {
      throw new WorkspacePathError("Choose a UTF-8 text file under 64 KB.");
    }
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } finally {
    closeSync(fd);
  }
}

function failure(error: unknown) {
  if (error instanceof WorkspacePathError) {
    const status: 400 | 403 | 404 | 409 = error.status === 403 || error.status === 404 || error.status === 409 ? error.status : 400;
    return { ok: false as const, status, error: error.message };
  }
  return { ok: false as const, status: 409 as const, error: "The project file could not be accessed or is no longer available." };
}

function words(french: boolean) {
  return french
    ? { apply: "Appliquer", applying: "Application en cours…", reject: "Refuser", proposed: "Modification proposée", applied: "Modification appliquée", rejected: "Modification refusée" }
    : { apply: "Apply", applying: "Applying…", reject: "Reject", proposed: "Proposed code change", applied: "Code change applied", rejected: "Code change rejected" };
}

function fallback(status: string, path: string, added: number, removed: number, caption: unknown) {
  return `${status} · ${path} (+${added} / -${removed})${typeof caption === "string" && caption ? `\n${caption}` : ""}`;
}

export function postCodeChange(args: {
  store: AgentCardStore;
  threadId: string;
  root: WidgetRoot;
  scope?: CodeChangeScope;
  french: boolean;
  authored?(messageId: string): void;
  previous?: Message;
}): AgentCardResult {
  if (!args.scope) return { ok: false, status: 403, error: unavailable };
  const owner = hash(args.scope.principal);
  if (args.previous?.widget?.codeChange?.owner !== undefined && args.previous.widget.codeChange.owner !== owner) {
    return { ok: false, status: 403, error: "This proposal belongs to another person." };
  }
  const input = parseCodeChangeInput(args.root);
  if (!input.ok) return { ...input, status: 400 };
  try {
    const { path, before, after, caption } = input.value;
    const file = checkFile(args.scope, path);
    const current = readFile(file);
    const start = current.indexOf(before);
    if (start < 0 || current.indexOf(before, start + 1) >= 0) {
      return { ok: false, status: 409, error: "The before passage must match exactly once in the current file." };
    }
    const next = current.slice(0, start) + after + current.slice(start + before.length);
    const { patch, added, removed } = codeChangeDiff(file.path, current, next);
    if (Buffer.byteLength(next) > CODE_CHANGE_MAX_BYTES || Buffer.byteLength(patch) > CODE_CHANGE_MAX_BYTES) {
      return { ok: false, status: 400, error: "The proposed file or diff is too large. Propose a smaller change." };
    }
    if ([file.path, patch, before, after].some((text) => redactSecretsInText(text) !== text)) {
      return { ok: false, status: 400, error: "The proposal contains sensitive text. Leave those lines out of the proposal." };
    }
    const base = hash(current);
    const result = hash(next);
    const sameProposal = (row: Message) => {
      const widget = row.widget;
      return !widget?.settled && widget?.codeChange?.target === file.target &&
        widget.codeChange.base === base && widget.codeChange.result === result;
    };
    const earlier = args.previous ? undefined : args.store.messagesFor(args.threadId).find(sameProposal);
    if (earlier) {
      args.authored?.(earlier.id);
      return { ok: true, messageId: earlier.id };
    }
    const labels = words(args.french);
    const action = { type: CODE_CHANGE_ACTION };
    const summary = caption ? redactSecretsInText(caption) : undefined;
    const parsed = parseWidgetInput({
      type: "Card", caption: summary,
      confirm: { label: labels.apply, action }, cancel: { label: labels.reject, action },
    });
    if (!parsed.ok) return { ...parsed, status: 400 };
    const row = {
      role: "bot", kind: "text",
      text: fallback(labels.proposed, file.path, added, removed, summary),
      widget: {
        v: 1,
        root: {
          ...parsed.value, presentation: CODE_CHANGE_PRESENTATION, path: file.path, patch, added, removed,
          language: codeLanguageLabel(file.path, args.french ? "Texte brut" : "Plain text"),
          applying: labels.applying, applied: labels.applied, rejected: labels.rejected, french: args.french,
        },
        ...(args.previous ? { rev: (args.previous.widget?.rev ?? 0) + 1 } : {}),
        codeChange: { owner, target: file.target, base, result, start, length: before.length, replacement: after },
      },
    } as const;
    if (JSON.stringify(row.widget).length > WIDGET_LIMITS.bytes) {
      return { ok: false, status: 400, error: "The code change is too large for one card. Propose a smaller change." };
    }
    const message = args.previous ? args.store.patchMessage(args.threadId, args.previous.id, row) : args.store.appendMessage(args.threadId, row);
    if (!message) return { ok: false, status: 404, error: "That proposal is no longer in this conversation." };
    args.authored?.(message.id);
    return { ok: true, messageId: message.id };
  } catch (error) {
    return failure(error);
  }
}

function replaceFile(scope: CodeChangeScope, file: ReturnType<typeof checkFile>, base: string, next: string) {
  const temporary = join(dirname(file.absolute), `.code-change-${randomUUID()}`);
  try {
    writeFileSync(temporary, next, { flag: "wx", mode: 0o600 });
    chmodSync(temporary, Number(file.stat.mode & 0o777n));
    const latest = checkFile(scope, file.path);
    if (latest.target !== file.target || identity(latest.stat) !== identity(file.stat) || hash(readFile(latest)) !== base) throw changed();
    renameSync(temporary, latest.absolute);
  } finally {
    try { unlinkSync(temporary); } catch { /* renamed, or never created */ }
  }
}

export function decideCodeChange(args: {
  store: Pick<AgentCardStore, "patchMessage">;
  threadId: string;
  message: Message;
  scope?: CodeChangeScope;
  principal?: string;
  ref: "confirm" | "cancel";
  sendId?: string;
}) {
  const { scope, message, ref, sendId } = args;
  const widget = message.widget!;
  const change = widget.codeChange!;
  const { path, added, removed, caption, french } = widget.root;
  if (!args.principal || hash(args.principal) !== change.owner) {
    return { ok: false as const, status: 403, error: "This proposal belongs to another person." };
  }
  if (typeof path !== "string" || typeof added !== "number" || typeof removed !== "number") {
    return { ok: false as const, status: 409, error: "The code proposal is incomplete." };
  }
  if (widget.settled) {
    if (sendId && sendId === widget.settled.sendId && ref === widget.settled.ref) return { ok: true as const, message };
    return { ok: false as const, status: 409, error: "This code change already has a decision." };
  }
  try {
    if (ref === "confirm") {
      if (!scope) return { ok: false as const, status: 403, error: unavailable };
      const file = checkFile(scope, path);
      if (file.target !== change.target) throw changed();
      const current = readFile(file);
      if (hash(current) !== change.result) {
        if (hash(current) !== change.base) throw changed();
        const next = current.slice(0, change.start) + change.replacement + current.slice(change.start + change.length);
        if (hash(next) !== change.result) throw changed();
        replaceFile(scope, file, change.base, next);
      }
    }
    const labels = words(french === true);
    const applied = ref === "confirm";
    const settled = { ref, label: applied ? labels.applied : labels.rejected, tone: applied ? "confirm" as const : "cancel" as const, at: Date.now(), ...(sendId ? { sendId } : {}) };
    const patched = args.store.patchMessage(args.threadId, message.id, {
      text: fallback(settled.label, path, added, removed, caption),
      widget: { ...widget, settled },
    });
    return patched ? { ok: true as const, message: patched } : { ok: false as const, status: 409, error: "The code proposal is no longer in this conversation." };
  } catch (error) {
    return failure(error);
  }
}
