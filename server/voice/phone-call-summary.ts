// The summary of a phone call that spoke with its bot's own voice, written
// by the bot's own model.
//
// The service that owns the line writes one summary when a call ends. For
// a call this server carried it asks here, on the call socket's own path
// and ticket (phone-call-voice.ts, a first frame `summary`): the bot's own
// engine and model write it, signed in as the bot's turns are, so what was
// said on the call goes to no other model. A bot whose model is on the
// person's own computer sends nothing outside, summary included. The line
// gives the instruction it gives its own summaries and the call's words,
// with said digits already masked; it masks and scrubs what comes back as
// it does every summary.
//
// When the bot's model cannot write (its engine has no one-off text call,
// it does not answer in time, it gives nothing), the answer is a refusal
// and the line writes its plain line. This server asks no other model.
export const SUMMARY_MS = 30_000;
const INSTRUCTION_MAX = 2_000;
const TEXT_MAX = 12_000;
const SUMMARY_MAX = 4_000;

export interface CallSummaryDeps {
  /** One text written by that bot's own model: its engine, its model and
   * the sign-in its turns use. null when it has no such call. */
  botText?(botId: string, prompt: string, signal: AbortSignal): Promise<string | null>;
  /** Tests: the wait, shortened. */
  summaryMs?: number;
}

/** The summary the bot's own model wrote, or null when it wrote none. */
export async function callSummary(deps: CallSummaryDeps, botId: string, asked: { instruction?: unknown; text?: unknown }): Promise<string | null> {
  const instruction = typeof asked.instruction === "string" ? asked.instruction.trim().slice(0, INSTRUCTION_MAX) : "";
  const said = typeof asked.text === "string" ? asked.text.trim().slice(-TEXT_MAX) : "";
  if (!deps.botText || !instruction || !said) return null;
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), deps.summaryMs ?? SUMMARY_MS);
  timer.unref();
  try {
    const written = await Promise.race([
      deps.botText(botId, `${instruction}\n\nTranscript:\n${said}`, limit.signal),
      new Promise<null>((resolve) => limit.signal.addEventListener("abort", () => resolve(null), { once: true })),
    ]);
    return typeof written === "string" && written.trim() ? written.trim().slice(0, SUMMARY_MAX) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** What `botOwnText` needs of the server: the bot, its engine, and the
 * server's own one-off call for a bot (signed in as its turn is, booked as
 * that bot's usage). */
export interface BotTextHost {
  store: { bot(botId: string): { id: string; name: string; modelSelection: { instanceId: string; model?: string } } | undefined };
  registry: { get(instanceId: string): { instanceId: string; driverKind: string; generateText?: unknown } | undefined };
  policyModelRefusal(instance: { instanceId: string; driverKind: string }): string | undefined;
  bookedOneShot(bot: unknown, instance: unknown, purpose: string): (prompt: string, options?: { signal?: AbortSignal; model?: string; noThinking?: boolean; maxTokens?: number }) => Promise<string>;
}

/** A bot's own model for one text: the engine and the model its turns run
 * on. null when that engine may not serve or has no one-off text call. */
export function botOwnText(host: () => BotTextHost): NonNullable<CallSummaryDeps["botText"]> {
  return async (botId, prompt, signal) => {
    const { store, registry, policyModelRefusal, bookedOneShot } = host();
    const bot = store.bot(botId);
    const instance = bot ? registry.get(bot.modelSelection.instanceId) : undefined;
    if (!bot || !instance || typeof instance.generateText !== "function" || policyModelRefusal(instance)) return null;
    return bookedOneShot(bot, instance, "call-summary")(prompt, { signal, noThinking: true, maxTokens: 400, ...(bot.modelSelection.model ? { model: bot.modelSelection.model } : {}) });
  };
}
