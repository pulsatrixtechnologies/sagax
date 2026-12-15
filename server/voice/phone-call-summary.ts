// The summary of a phone call that spoke with its bot's own voice, written
// by the bot's own model.
//
// The service that owns the line writes one summary when a call ends. For
// a call this server carried it asks here, on the call socket's own path
// and ticket (phone-call-voice.ts, a first frame `summary` that names the
// call's parts): the model the call's turns ran on writes it, signed in as
// a turn of the person who was on the call is, in the call's own
// conversation. So what was said on the call goes to no other model, and
// to no other account: the bot's settings of the moment, its owner and
// another conversation decide nothing here (the call kept what it
// resolved). A bot whose model is on the person's own computer sends
// nothing outside, summary included. The line gives the instruction it
// gives its own summaries and the call's words, with said digits already
// masked; it masks and scrubs what comes back as it does every summary.
//
// The voice rule holds for this text as it holds for the call's voice
// (voice-mode.ts): the person's own account first; the person's own paid
// key only when they already permitted the paid fallback; the
// organization's means only when the administrator allowed them for
// members' voice and this person holds the grant, its model server and the
// server's own local models included; never another person's account. A
// model on the person's own computer or own model server needs no account.
//
// When the call's model cannot write under that rule (no call kept, its
// engine is gone or has no one-off text call, the account that would serve
// is not one the rule allows, it does not answer in time, it gives
// nothing), the answer is a refusal and the line writes its plain line.
// This server asks no other model.
import { createBotOneShotAccess } from "../index-leaves/orgTurnAccess.ts";
import { isPiOrgServedModel } from "../models/pi-local-model.ts";
import type { VoiceModeDeps, VoiceSpeaker } from "./voice-mode-types.ts";
import { orgMeansServe } from "./voice-mode.ts";

export const SUMMARY_MS = 30_000;
const INSTRUCTION_MAX = 2_000;
const TEXT_MAX = 12_000;
const SUMMARY_MAX = 4_000;

/** The engine and model a call's turns ran on. */
export interface CallModel { instanceId: string; model?: string }

/** What a call kept for its summary. */
export interface SummaryCall {
  botId: string;
  /** The call's own conversation. */
  threadId: string;
  /** The person who was on the call. */
  speaker: VoiceSpeaker;
  model?: CallModel;
}

export interface CallSummaryDeps {
  /** One text written by the model that call's turns ran on, signed in as
   * that person's turn is. null when it may not or cannot write. */
  botText?(call: SummaryCall, prompt: string, signal: AbortSignal): Promise<string | null>;
  /** Tests: the wait, shortened. */
  summaryMs?: number;
}

/** The summary the call's own model wrote, or null when it wrote none. */
export async function callSummary(deps: CallSummaryDeps, call: SummaryCall, asked: { instruction?: unknown; text?: unknown }): Promise<string | null> {
  const instruction = typeof asked.instruction === "string" ? asked.instruction.trim().slice(0, INSTRUCTION_MAX) : "";
  const said = typeof asked.text === "string" ? asked.text.trim().slice(-TEXT_MAX) : "";
  if (!deps.botText || !instruction || !said) return null;
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), deps.summaryMs ?? SUMMARY_MS);
  timer.unref();
  try {
    const written = await Promise.race([
      deps.botText(call, `${instruction}\n\nTranscript:\n${said}`, limit.signal),
      new Promise<null>((resolve) => limit.signal.addEventListener("abort", () => resolve(null), { once: true })),
    ]);
    return typeof written === "string" && written.trim() ? written.trim().slice(0, SUMMARY_MAX) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The account a text ran on, as a turn records it (index-leaves/orgTurnAccess.ts). */
export interface RanOn { via?: string; payer?: string; payerPrincipalId?: string }

type VoiceRule = Pick<VoiceModeDeps, "organization" | "credentialPolicy" | "orgMeansForMembers" | "serverKeyAllowed">;

const same = (a: string | undefined, b: string | undefined): boolean => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

/** Whether the voice rule lets this account write the summary of that
 * person's call. `ranOn` absent: no account at all, a model the server
 * serves itself: the organization's own means when `orgServed` (its model
 * server, or the server's own local host: models/pi-local-model.ts
 * isPiOrgServedModel), else the person's own (their computer, their own
 * model server). `ownServer`: the engine is the person's own model server,
 * which bills no key. */
export async function voiceRuleServes(voice: VoiceRule, call: Pick<SummaryCall, "speaker" | "threadId">, ranOn: RanOn | undefined, ownServer = false, orgServed = false): Promise<boolean> {
  // a solo server is the person's own computer and means
  if (!voice.organization) return true;
  if (!ranOn) return !orgServed || orgMeansServe(voice, call.speaker);
  if (ranOn.payer === "organization" || ranOn.via === "org-account" || ranOn.via === "org-key" || ranOn.via === "server") return orgMeansServe(voice, call.speaker);
  // another person's account (the bot's owner, for someone the bot is shared with) is never the caller's
  if (!same(ranOn.payerPrincipalId, call.speaker.principalId)) return false;
  if (ranOn.via === "subscription" || ownServer) return true;
  // the person's own paid key: only through the paid fallback they already permitted
  return (await voice.credentialPolicy?.(call.speaker, call.threadId))?.paidKeyConfirmed === true;
}

type TextOptions = { signal?: AbortSignal; model?: string; noThinking?: boolean; maxTokens?: number; access?: unknown; onUsage?: unknown };
type TextEngine = { instanceId: string; driverKind: string; personalOwner?: unknown; generateText?: (prompt: string, options?: TextOptions) => Promise<string> };

/** What `botOwnText` needs of the server: the bot, the engine the call ran
 * on, the account a turn of that person signs in with, and the usage row
 * of a bot's one-off call. */
export interface BotTextHost {
  store: { bot(botId: string): { id: string; name: string } | undefined };
  registry: { get(instanceId: string): TextEngine | undefined };
  policyModelRefusal(instance: { instanceId: string; driverKind: string }): string | undefined;
  backgroundUsage(bot: unknown, instance: unknown, purpose: string): unknown;
  /** Tests: the account resolution, in place of the server's own. */
  speakerAccess?: (bot: unknown, instance: TextEngine, speaker: { origin: "person"; principalId: string }, model: string | undefined, threadId: string) => Promise<{ access?: unknown; ranOn?: RanOn }>;
}

/** The model a call ran on, for one text: its engine, its model, and the
 * account of the person who was on the call. null when that engine may not
 * serve, has no one-off text call, or the voice rule does not allow the
 * account that would write. */
export function botOwnText(host: () => BotTextHost, voice: VoiceRule): NonNullable<CallSummaryDeps["botText"]> {
  return async (call, prompt, signal) => {
    const server = host();
    const bot = server.store.bot(call.botId);
    const instance = bot && call.model ? server.registry.get(call.model.instanceId) : undefined;
    if (!bot || !call.model || !instance || typeof instance.generateText !== "function" || server.policyModelRefusal(instance)) return null;
    const model = call.model.model;
    const speaker = { origin: "person" as const, principalId: call.speaker.principalId };
    const resolve = server.speakerAccess ?? ((...given: Parameters<NonNullable<BotTextHost["speakerAccess"]>>) => createBotOneShotAccess(() => server as never)(given[0], given[1], { speaker: given[2], model: given[3], threadId: given[4] }) as Promise<{ access?: unknown; ranOn?: RanOn }>);
    const resolved = await resolve(bot, instance, speaker, model, call.threadId);
    const own = (resolved.access as { localKeyPrincipal?: string } | undefined)?.localKeyPrincipal;
    const ownServer = same(typeof instance.personalOwner === "string" ? instance.personalOwner : undefined, call.speaker.principalId) || same(own, call.speaker.principalId);
    if (!(await voiceRuleServes(voice, call, resolved.ranOn, ownServer, isPiOrgServedModel(instance.driverKind, model)))) return null;
    return instance.generateText(prompt, {
      signal, noThinking: true, maxTokens: 400, ...(model ? { model } : {}),
      ...(resolved.access ? { access: resolved.access } : {}),
      onUsage: server.backgroundUsage(bot, instance, "call-summary"),
    });
  };
}
