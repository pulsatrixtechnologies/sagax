/** startOfflineBriefTurn (#8606, lot 3 of #5951's plan): while the
 * organization server is down, the person's computer answers its own bots
 * from the offline brief (#6579). The send route hands it the line; the leaf
 * writes the line, streams the brief's model's answer through the same
 * runtime frames every turn uses, writes the reply, books the turn at no
 * cost, and marks the conversation as answered from a brief. Solo servers
 * only, a person's own direct conversation, and only a bot with a stored
 * brief; anything else gives null and the route goes on as before. Only
 * the person’s own connector calls can run here. */
import { unprovenLineText } from "../messages/written-by.ts";
import { localMemoryHash, organizationReconnected } from "../offline-reconnect.ts";
import { offlineBriefConnectors } from "./offlineBriefConnectors.ts";
import { personWord, type PersonLanguage } from "../people/person-words.ts";
import { newEventId } from "../contracts.ts";
import type { OpenAIChatMessage } from "../drivers/openai-chat-message.ts";
import { markOfflineConversation, readOfflineBrief, type OfflineBrief } from "../offline-brief.ts";
import { writtenOf, type Declared } from "../messages/written-by.ts";
import { redactSecretsInText } from "../redact.ts";
import type { Message } from "../store.ts";
import { pickCallBrain, resolveCallBrainEndpoint, streamCallBrain, type CallBrainEndpoint } from "../voice/call-brain.ts";

export type Host = Record<string, any>;

export interface OfflineBriefSend extends Declared {
  botId: string;
  threadId: string;
  text: string;
  replyTo?: unknown;
  sendId?: string;
  dataContext?: unknown;
  sender?: { name?: string } & Record<string, unknown>;
  trigger?: unknown;
  speaker?: unknown;
}

/** The line's receipt, as every answered send gives it. */
type Receipt = { ok: true; threadId: string; message: Message } & Record<string, unknown>;

/** What a brief answers with: the soul and the rules, the names of the
 * skills and the first memory lines, and what is off while the server is
 * down. Nothing else travels: no team, no organization memory. */
export function offlineBriefPrompt(brief: OfflineBrief, language: PersonLanguage = "en"): string {
  const lines = [
    `You are ${brief.name}, answering from your offline brief while the organization server is unreachable.`,
    "",
    "## Soul",
    brief.soul.trim(),
    "",
    "## Rules",
    brief.rules.trim(),
  ];
  if (brief.skillNames.length) lines.push("", "## Skills (names only)", ...brief.skillNames.map((name) => `- ${name}`));
  if (brief.memoryLines.length) lines.push("", "## Recent memory", ...brief.memoryLines.map((line) => `- ${line}`));
  lines.push("", personWord(language, "offlineBrief.unavailable"));
  return lines.join("\n");
}

export function createStartOfflineBriefTurn(getHost: () => Host) {
  return async function startOfflineBriefTurn(input: OfflineBriefSend): Promise<Receipt | null> {
    const host = getHost();
    const { botId, threadId, text } = input;
    // The person's own computer only: an organization server runs its turns.
    if (host.IDENTITY?.kind === "perspicax") return null;
    const owner = host.ownerIdentity?.get();
    if (organizationReconnected(host.utilityParentPort, owner)) return null;
    // A reply, a page's data or a command: the usual path.
    if (input.replyTo || input.dataContext || text.startsWith("/")) return null;
    const bot = host.store.projectBotForTask(botId, threadId);
    const task = host.store.taskByThread(botId, threadId);
    if (!bot || !task) return null;
    // A person's own direct conversation, free right now.
    if (task.routineRunId || task.parallelOf || host.store.groupByThread(threadId) || host.isInternalTurn(threadId)) return null;
    if (host.threadBusy(botId, threadId) || host.activeGroupTurnForBot(botId) || host.parksBehindCoordination(botId, threadId) ||
      host.hasQueuedSteeredMessages(botId, threadId) || host.isShuttingDown()) return null;
    const root: string = host.DATA_DIR;
    const brief = readOfflineBrief(root, botId);
    if (!brief) return null;
    // The brief's model on this computer, reached directly; with none
    // reachable the line goes on the usual path.
    const engines = host.autoEnginesFor(bot, input.speaker, false, undefined, true);
    const listed = brief.model && engines.find((engine: any) => (engine.unranked ?? []).some((row: any) => row.id === brief.model));
    const hold = listed && brief.model
      ? { instanceId: listed.instanceId, model: brief.model, label: brief.model }
      : pickCallBrain(engines);
    if (!hold) return null;
    const endpoint = resolveCallBrainEndpoint(hold, host.registry.get(hold.instanceId));
    if (!endpoint || endpoint.via !== "direct") return null;

    const localStart = owner ? localMemoryHash(botId) : "";
    const userMessage: Message = host.store.appendMessage(threadId, {
      role: "user", kind: "text", text,
      ...(input.sendId ? { sendId: input.sendId } : {}),
      ...(input.sender ? { sender: input.sender } : {}),
      ...writtenOf(input),
    });
    // what startTurn writes for a person's own line
    host.store.setTaskAskedAt(botId, threadId, userMessage.at);
    host.clearUnattended(threadId);
    // busy, as for any turn: the conversation waits for the answer
    host.store.setTaskActivity(botId, threadId, "working");
    markOfflineConversation(root, threadId, botId, owner, userMessage.id, localStart);
    const controller = new AbortController();
    void answer(host, input, bot, brief, hold, endpoint, userMessage, controller.signal).catch(host.reportBackgroundError);
    return { ok: true, threadId, message: userMessage };
  };
}

async function answer(host: Host, input: OfflineBriefSend, bot: any, brief: OfflineBrief,
  hold: { instanceId: string; model: string }, endpoint: CallBrainEndpoint,
  userMessage: Message, signal: AbortSignal): Promise<void> {
  const { botId, threadId } = input;
  const startedAt = Date.now();
  const engine = host.registry.get(hold.instanceId);
  const driverKind = String(engine?.driverKind ?? "local");
  const turnId = newEventId();
  const connectors = offlineBriefConnectors(host, input, bot, engine);
  const messages: OpenAIChatMessage[] = [{ role: "system", content: offlineBriefPrompt(brief, connectors.language) }];
  // the conversation's recent text lines, the person's newest last
  const rows = host.store.activePath(threadId).filter((row: Message) =>
    (row.role === "user" || row.role === "bot") && row.kind === "text" && typeof row.text === "string" && row.text.trim());
  for (const row of rows.slice(-9)) {
    const role = row.role === "user" ? "user" : "assistant";
    const text = row.application ? unprovenLineText(row.text as string, row.application) : row.text as string;
    const last = messages.at(-1);
    if (last && last !== messages[0] && last.role === role) last.content = `${last.content}\n${text}`;
    else messages.push({ role, content: text });
  }
  while (messages.length > 1 && messages.at(-1)!.role !== "user") messages.pop();

  let streamed = "";
  // the same frame every turn's text streams in
  const speak = (delta: string) => host.broadcast({ kind: "runtime", event: {
    eventId: newEventId(), provider: driverKind, providerInstanceId: hold.instanceId, threadId, turnId,
    createdAt: new Date().toISOString(), type: "content.delta", streamKind: "assistant_text", delta,
  } });
  try {
    const result = await streamCallBrain({ endpoint, messages, briefTools: connectors.tools, signal, onText: (delta) => { streamed += delta; speak(delta); } });
    const text = (result.text || streamed).trim();
    const reply = redactSecretsInText(await connectors.answer(result.requestedTools));
    if (reply) speak(streamed ? `\n${reply}` : reply);
    const said = redactSecretsInText([text, reply].filter(Boolean).join("\n"));
    if (said) {
      host.store.appendMessage(threadId, {
        role: "bot", kind: "text", text: said, requestMessageId: userMessage.id,
        turnRun: { instanceId: hold.instanceId, model: endpoint.model },
      });
    }
    host.noteBotRead(botId, threadId, [userMessage.id]);
    host.markTaskContextExternallyUpdated(bot, threadId, false);
    // A turn in the ledger, at no cost: the person's own computer ran it.
    host.bookTurnUsage({
      botId, botName: bot.name, threadId, instanceId: hold.instanceId, driverKind, model: endpoint.model,
      input: result.usage?.input ?? 0, output: result.usage?.output ?? 0,
      ...(result.usage?.cachedInput ? { cachedInput: result.usage.cachedInput } : {}),
      costUsd: 0, durationMs: Date.now() - startedAt, trigger: input.trigger ?? { kind: "owner" },
    }, Boolean(result.usage));
  } catch (error) {
    // The organization server is still down: one honest line, the usual path
    // is not a fallback here.
    console.warn(`[offline-brief] ${threadId}: the local model could not answer: ${error instanceof Error ? error.message : String(error)}`);
    host.store.appendMessage(threadId, {
      role: "bot", kind: "activity", turnSucceeded: false,
      tool: { name: "The offline model could not answer this line.", ok: false },
    });
  } finally {
    host.store.setTaskActivity(botId, threadId, "idle");
  }
}