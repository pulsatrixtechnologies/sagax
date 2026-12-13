// A generated title waits for the first reply, then names the chat from that
// exchange. A hand-written title is never replaced. The small-task model is
// used only when one is already chosen and can write; otherwise the bot's model.
import { titleConversationExcerpt } from "./thread-title.ts";
import type { Message } from "../store.ts";

const MAX_ID = 200;

export interface SummaryChoice {
  instanceId: string;
  model: string;
}

export interface TitleJob {
  threadId: string;
  botId: string;
  groupId?: string;
  snippet: string;
  request: string;
}

export interface ArmedTitle extends TitleJob {
  excerpt: string;
}

/** A stored small-task choice, or null. A bad shape is null, never a guess. */
export function readSummaryModel(raw: unknown): SummaryChoice | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  const { instanceId, model } = raw as Record<string, unknown>;
  if (typeof instanceId !== "string" || typeof model !== "string") return null;
  const id = instanceId.trim();
  const name = model.trim();
  if (!id || !name || id.length > MAX_ID || name.length > MAX_ID) return null;
  return { instanceId: id, model: name };
}

/** The small-task model when it can write, otherwise the bot's model. */
export function titleWriter(input: {
  summary: SummaryChoice | null;
  summaryCanWrite: boolean;
  bot: SummaryChoice;
}): SummaryChoice & { source: "summary" | "bot" } {
  if (input.summary && input.summaryCanWrite) return { ...input.summary, source: "summary" };
  return { ...input.bot, source: "bot" };
}

/** True while the row still carries the machine snippet. A hand-written title is not that. */
export function titleStillMachine(current: string | undefined, snippet: string): boolean {
  return current === snippet;
}

/** Whether this turn may ask for a title after its first reply. A peer-opened row never does. */
export function shouldArmTitle(input: { peer: boolean; snippet?: string; request: string; enabled: boolean }): boolean {
  return !input.peer && input.enabled && Boolean(input.snippet?.trim()) && Boolean(input.request.trim());
}

const armed = new Map<string, TitleJob>();

export function armTitleAfterReply(job: TitleJob): void {
  const request = job.request.trim();
  if (!job.threadId || !job.snippet.trim() || !request) return;
  armed.set(job.threadId, { ...job, request });
}

/** The person's words and the first reply, with attachment markup removed. */
export function firstReplyExcerpt(request: string, reply: string): string {
  const messages = [
    { id: "request", at: 1, role: "user", kind: "text", text: request },
    { id: "reply", at: 2, role: "bot", kind: "text", text: reply },
  ] as Message[];
  return titleConversationExcerpt(messages);
}

/** The first non-empty reply consumes the arm. An empty reply leaves it for a later line. */
export function consumeFirstReply(threadId: string, reply: string): ArmedTitle | null {
  if (!reply.trim()) return null;
  const job = armed.get(threadId);
  if (!job) return null;
  armed.delete(threadId);
  return { ...job, excerpt: firstReplyExcerpt(job.request, reply) };
}

export function resetTitleAfterReply(): void {
  armed.clear();
  settler = null;
}

type Settler = (job: ArmedTitle) => void;
let settler: Settler | null = null;

export function setTitleAfterReplySettler(next: Settler | null): void {
  settler = next;
}

/** Note the first reply. With no settler this does nothing and keeps the arm. */
export function noteFirstReplyForTitle(threadId: string, reply: string): void {
  if (!settler) return;
  const job = consumeFirstReply(threadId, reply);
  if (!job) return;
  settler(job);
}

export interface TitleSettleDeps {
  titlesEnabled: () => boolean;
  currentTitle: () => string | undefined;
  writer: () => (SummaryChoice & { source: "summary" | "bot" }) | null | Promise<(SummaryChoice & { source: "summary" | "bot" }) | null>;
  generate: (choice: SummaryChoice & { source: "summary" | "bot" }, excerpt: string) => Promise<string | null>;
  write: (title: string) => void;
}

/** Ask once, and write only while the snippet is still the title. */
export async function settleTitleAfterReply(job: ArmedTitle, deps: TitleSettleDeps): Promise<void> {
  if (!deps.titlesEnabled()) return;
  if (!titleStillMachine(deps.currentTitle(), job.snippet)) return;
  const choice = await deps.writer();
  if (!choice) return;
  const title = await deps.generate(choice, job.excerpt);
  if (!title) return;
  if (!titleStillMachine(deps.currentTitle(), job.snippet)) return;
  deps.write(title);
}
