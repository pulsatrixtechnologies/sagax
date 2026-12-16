import type { Decider } from "./decider-contract.ts";
export type { Decider } from "./decider-contract.ts";
// The decision model: a fast classifier that picks among options Sagax
// already knows (which bot answers a room message, what kind of request a
// bot on Auto received, and later which element to click or which tools to
// mount) in a few hundred milliseconds, before
// any engine turn starts. It never does the work itself.
//
// Modelled on server/tts/index.ts: a key-free status for Settings, a key
// check, and one module per backend behind a common shape: Jev (or a
// Jev-compatible server through the hidden `baseUrl`), and a local decision
// model a local model server announces (local.ts, sources.ts), picked as the
// source in Settings [D-20261215-039]. Jev stays the source until a person
// picks another: a local model that appears is never switched to by itself.
// When the chosen local model is no longer announced, nothing is asked and
// the usual rule decides: it never falls back to Jev on its own.
//
// The contract every caller relies on: it NEVER throws into a turn. No key,
// the switch off, the job off, a timeout, an HTTP error, an overloaded
// vendor, a malformed answer: each comes back as { ok: false, reason } and
// the caller does exactly what it did before this module existed.
//
// On a Cloud Pro home, decisions are included: with no Jev key of the
// person's own, the Admin's relay token (included-services.ts) is used, only
// ever with the relay's URL and only for the requests the relay accepts
// (relay.ts), and the switch counts as on until turned off.
import type { AppConfig } from "../config.ts";
import { deciderCredential, type ServiceCredential } from "../included-services.ts";
import { jevBackend } from "./jev.ts";
import { localBackend } from "./local.ts";
import { chosenLocalSource, deciderLocalSources, deciderSourceKey, forgetDeciderSourceKey, keepDeciderSourceKey, type DeciderLocalSource } from "./sources.ts";
import { appendDeciderLog, stateHash } from "./log.ts";
import { KEY_CHECK_QUESTION, KEY_CHECK_STATE, relayAccepts, relaySeam } from "./relay.ts";
import type {
  Answers, AskOptions, BackendResult, ChoiceAnswer, ChoiceQuestion, DeciderBackend, DeciderFailure, DeciderJob,
  DeciderProvider, DeciderQuestion, DeciderResult, DeciderSeam,
} from "./types.ts";

export { DECIDER_JOBS } from "./types.ts";

/** Used when a caller passes no timeout. Room routing passes its own. */
export const DEFAULT_DECIDER_TIMEOUT_MS = 1_500;
/** The Settings key check is one tiny call a person is waiting on. */
export const KEY_CHECK_TIMEOUT_MS = 10_000;
const MIN_TIMEOUT_MS = 50;
const MAX_TIMEOUT_MS = 30_000;

const BACKENDS: Record<DeciderProvider, DeciderBackend> = { jev: jevBackend, local: localBackend };

/** What a call goes out with. `local`: the chosen announced source, whose
 * key is read only when the call is made (sources.ts). */
type DeciderAccount = ServiceCredential & { local?: DeciderLocalSource };

type DeciderConfig = NonNullable<AppConfig["decider"]>;

/** The refusal of a save that names a source nobody announces now. */
export const DECIDER_SOURCE_GONE = "decider_source_gone";

export function deciderProvider(cfg: AppConfig): DeciderProvider | "off" {
  const provider = cfg.decider?.provider ?? "jev";
  return provider in BACKENDS ? (provider as DeciderProvider) : "off";
}

/** The key a call uses and the one base URL it goes to: the person's own
 * (a draft being tested, else the config value or the desktop's encrypted
 * store handed over as env) with `decider.baseUrl` or Jev's own, else Cloud
 * Pro's included token with the Admin's relay, but only where the relay
 * accepts that seam: any other job has only an own key. Resolved on every
 * call. With a local source chosen (#8129) it is that source while it is
 * announced and nothing otherwise: no Jev key and no included token stands
 * in for it. A draft key being tested is always a Jev key. `list`: a status
 * read, which issues no key. */
function deciderAccount(cfg: AppConfig, seam?: DeciderSeam, draft?: string, list = true): DeciderAccount | null {
  if (deciderProvider(cfg) === "local" && !draft?.trim()) {
    const local = chosenLocalSource(cfg.decider?.source, list);
    keepDeciderSourceKey(local);
    return local ? { token: "", api: local.baseUrl, included: false, local } : null;
  }
  if (deciderProvider(cfg) !== "local") keepDeciderSourceKey(null);
  const account = deciderCredential(draft?.trim() || cfg.decider?.key, cfg.decider?.baseUrl);
  return account?.included && seam && !relaySeam(seam) ? null : account;
}

/** A key is on file, or Cloud Pro includes decisions here. */
export function deciderConfigured(cfg: AppConfig): boolean {
  return Boolean(deciderAccount(cfg));
}

/** Cloud Pro includes decisions on this machine, whatever key is saved:
 * what clearing an own key falls back to. */
export function deciderIncludedHere(): boolean {
  return deciderCredential(undefined, undefined)?.included === true;
}

/** The master switch as it takes effect: off while there is no key. With an
 * own key it is on once switched on (saving the key does that); with Cloud
 * Pro's included decisions it is on until someone switches it off. */
export function deciderEnabled(cfg: AppConfig): boolean {
  const account = deciderAccount(cfg);
  if (!account || deciderProvider(cfg) === "off") return false;
  return account.included ? cfg.decider?.enabled !== false : cfg.decider?.enabled === true;
}

/** Jobs that stay off until the person switches them on themselves
 * [D-20261216-002]: sorting Auto mode's requests sends each request's words
 * out, so an update or a saved key never starts it. */
const OFF_UNTIL_SWITCHED_ON: ReadonlySet<DeciderJob> = new Set<DeciderJob>(["taskClass"]);

/** One job's own switch. For the room job, absent means on: turning the
 * decider on turns on room routing unless it was switched off by hand. A job
 * in OFF_UNTIL_SWITCHED_ON is on only once stored as on. */
export function deciderJobOn(cfg: AppConfig, job: DeciderJob): boolean {
  const stored = cfg.decider?.jobs?.[job];
  return OFF_UNTIL_SWITCHED_ON.has(job) ? stored === true : stored !== false;
}

/** Whether a job would be asked right now. Callers check this before they
 * spend any effort building a request. */
export function deciderReady(cfg: AppConfig, job: DeciderJob): boolean {
  return deciderEnabled(cfg) && deciderJobOn(cfg, job) && Boolean(deciderAccount(cfg, job));
}

/** What Settings needs. Never the key, and not the base URL either: that is
 * an operator setting with no UI. `included`: the decisions are Cloud Pro's,
 * not a saved key. `jobs.taskClass` is left out while only the included
 * decisions are there and their relay does not take that job
 * [D-20261216-003]: Settings then draws no switch for it, and the stored
 * choice comes back with a key of the person's own. */
export function describeDecider(cfg: AppConfig) {
  const account = deciderAccount(cfg);
  const sortable = !account?.included || relaySeam("taskClass");
  // #8129: the local decision models announced now, by name and by the
  // server that announces each (never an address or a key), and the one
  // chosen, even when it is no longer announced. No `sources`: none is
  // announced and Jev is the source, so Settings draws no Source row.
  const local = deciderProvider(cfg) === "local";
  const named = ({ id, model, endpoint }: Pick<DeciderLocalSource, "id" | "model" | "endpoint">) => ({ id, model, ...(endpoint ? { endpoint } : {}) });
  const sources = deciderLocalSources().map((source) => ({ id: source.id, model: source.model, server: source.server, ...(source.endpoint ? { endpoint: source.endpoint } : {}) }));
  const chosen = local ? cfg.decider?.source : undefined;
  return {
    provider: local ? "local" as const : "jev" as const,
    ...(sources.length || local ? { sources } : {}),
    ...(chosen ? { source: named(chosen) } : {}),
    configured: Boolean(account),
    ...(account?.included ? { included: true as const } : {}),
    enabled: deciderEnabled(cfg),
    jobs: { roomRouting: deciderJobOn(cfg, "roomRouting"), ...(sortable ? { taskClass: deciderJobOn(cfg, "taskClass") } : {}) },
  };
}

/** The config write a Settings save becomes.
 *
 * Owner rule: the switch is off while no key is saved, and saving a key is
 * the "turn it on": it switches the decider and its room job on, with no
 * extra step. It never switches on sorting Auto mode's requests
 * [D-20261216-002]. Clearing the key switches it off, unless Cloud Pro includes
 * decisions here (`included`): then it falls back to them as it stands.
 * Explicit values in the same patch win. Jobs merge per job, because
 * saveConfig replaces a section's nested objects whole. Returns an error for
 * a switch-on with no key and nothing included.
 *
 * Picking a source (#8129) is its own gesture: `provider: "local"` needs a
 * `source` that is announced now, and changes no switch; with it chosen the
 * master switch needs no key. `provider: "jev"` goes back to the key. */
export function deciderSavePatch(
  patch: Partial<DeciderConfig>,
  current: DeciderConfig | undefined,
  included = false,
): { ok: true; patch: Partial<DeciderConfig> } | { ok: false; error: string; code?: typeof DECIDER_SOURCE_GONE } {
  const next: Partial<DeciderConfig> = { ...patch };
  const savingKey = typeof patch.key === "string" && Boolean(patch.key.trim());
  const clearingKey = typeof patch.key === "string" && !patch.key.trim();
  if (typeof patch.key === "string") next.key = patch.key.trim();
  if (savingKey) {
    next.enabled = patch.enabled ?? true;
    next.jobs = { ...current?.jobs, roomRouting: true, ...patch.jobs };
  } else if (clearingKey) {
    if (!included) next.enabled = false;
  } else if (patch.jobs) {
    next.jobs = { ...current?.jobs, ...patch.jobs };
  }
  const local = (next.provider ?? current?.provider) === "local";
  const source = local ? chosenLocalSource(next.source ?? current?.source) : null;
  if (next.provider === "local" || (local && next.source)) {
    // The code is what a screen reads to say it in the person's language.
    if (!source) return { ok: false, error: "This decision model is not announced right now. Pick another source.", code: DECIDER_SOURCE_GONE };
    next.source = { id: source.id, model: source.model, ...(source.endpoint ? { endpoint: source.endpoint } : {}) };
  }
  if (next.enabled === true && !savingKey && !current?.key?.trim() && !included && !source) {
    return { ok: false, error: "Save a Jev API key before turning on fast decisions." };
  }
  return { ok: true, patch: next };
}

export interface DeciderDeps {
  /** Read on every call, so a Settings change applies to the next decision. */
  config(): AppConfig;
  /** Tests pass a mock; production uses the global fetch. */
  fetch?: typeof fetch;
  /** Where the decision log goes. Omitted: nothing is logged. */
  dataDir?: string;
  now?: () => number;
}

export function createDecider(deps: DeciderDeps): Decider {
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? (() => performance.now());

  function gate(cfg: AppConfig, seam: DeciderSeam): DeciderFailure | null {
    if (deciderProvider(cfg) === "off") return "disabled";
    if (seam === "keyCheck") return null;
    if (!deciderConfigured(cfg)) return cfg.decider?.enabled === true ? "no_key" : "disabled";
    if (!deciderEnabled(cfg)) return "disabled";
    if (!deciderJobOn(cfg, seam)) return "job_off";
    // Only the included token, and the relay does not take this job.
    if (!deciderAccount(cfg, seam)) return "no_key";
    return null;
  }

  async function call<Qs extends Record<string, DeciderQuestion>>(
    seam: DeciderSeam,
    backend: DeciderBackend,
    request: { key: string; baseUrl?: string; model?: string; state: unknown; questions: Qs },
    options: AskOptions,
  ): Promise<DeciderResult<Answers<Qs>>> {
    const provider: DeciderProvider | undefined = backend.id;
    if (options.signal?.aborted) return { ok: false, ...(provider ? { provider } : {}), reason: "cancelled" };
    const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, options.timeoutMs ?? DEFAULT_DECIDER_TIMEOUT_MS));
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The race, not only the abort, bounds the call: a body that stalls
    // after its headers must not hold a room turn past the budget.
    const timedOut = new Promise<BackendResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ ok: false, reason: "timeout" });
      }, timeoutMs);
    });
    const started = now();
    let outcome: BackendResult;
    try {
      const decided = Promise.resolve()
        .then(() => backend.decide({ ...request, signal: controller.signal, fetch: fetchImpl }))
        .catch((): BackendResult => ({ ok: false, reason: "malformed" }));
      outcome = await Promise.race([decided, timedOut]);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }
    const latencyMs = Math.max(0, Math.round(now() - started));
    if (!outcome.ok && outcome.reason !== "timeout" && options.signal?.aborted) outcome = { ok: false, reason: "cancelled" };
    if (provider && deps.dataDir) {
      const first = outcome.ok ? Object.values(outcome.answers).find((answer) => answer.type === "choice") as ChoiceAnswer | undefined : undefined;
      appendDeciderLog(deps.dataDir, {
        at: new Date().toISOString(),
        seam,
        provider,
        ok: outcome.ok,
        ...(!outcome.ok ? { reason: outcome.reason, ...(outcome.status ? { status: outcome.status } : {}) } : {}),
        ...(first ? { choice: first.choice } : {}),
        pTop: first?.pTop ?? null,
        margin: first?.margin ?? null,
        latencyMs,
        ...(outcome.ok && outcome.inputTokens !== undefined ? { inputTokens: outcome.inputTokens } : {}),
        stateHash: stateHash(request.state),
      });
    }
    if (!outcome.ok) return { ok: false, ...(provider ? { provider } : {}), reason: outcome.reason, ...(outcome.status ? { status: outcome.status } : {}), latencyMs };
    return {
      ok: true,
      provider: provider!,
      answers: outcome.answers as Answers<Qs>,
      latencyMs,
      ...(outcome.inputTokens !== undefined ? { inputTokens: outcome.inputTokens } : {}),
      ...(outcome.model ? { model: outcome.model } : {}),
    };
  }

  /** One call on the account's own backend: the chosen local source with
   * its key read now, else Jev. */
  async function send<Qs extends Record<string, DeciderQuestion>>(
    seam: DeciderSeam,
    account: DeciderAccount,
    state: unknown,
    questions: Qs,
    options: AskOptions,
  ): Promise<DeciderResult<Answers<Qs>>> {
    const local = account.local;
    if (!local) return call(seam, jevBackend, { key: account.token, baseUrl: account.api, state, questions }, options);
    const result = await call(seam, localBackend, { key: deciderSourceKey(local), baseUrl: local.baseUrl, model: local.model, state, questions }, options);
    if (!result.ok && result.reason === "rejected") forgetDeciderSourceKey(local);
    return result;
  }

  async function ask<Qs extends Record<string, DeciderQuestion>>(
    seam: DeciderSeam,
    state: unknown,
    questions: Qs,
    options: AskOptions = {},
  ): Promise<DeciderResult<Answers<Qs>>> {
    try {
      const cfg = deps.config();
      const refused = gate(cfg, seam);
      if (refused) return { ok: false, reason: refused };
      const account = deciderAccount(cfg, seam, undefined, false);
      // The chosen local source stopped being announced since the gate.
      if (!account) return { ok: false, reason: "no_key" };
      // Through the included token, only the exact requests the relay takes.
      if (account.included && !relayAccepts(seam, state, questions)) return { ok: false, reason: "misconfigured" };
      return await send(seam, account, state, questions, options);
    } catch {
      return { ok: false, reason: "malformed" };
    }
  }

  const single = <A>(result: DeciderResult<{ answer: A }>): DeciderResult<A> =>
    result.ok ? { ...result, answers: result.answers.answer } : result;

  return {
    ask,
    async choose<K extends string>(
      seam: DeciderSeam,
      state: unknown,
      question: { instructions: string; options: Record<K, string> },
      options?: AskOptions,
    ): Promise<DeciderResult<ChoiceAnswer<K>>> {
      const asked: { answer: ChoiceQuestion<K> } = { answer: { type: "choice", instructions: question.instructions, options: question.options } };
      return single(await ask(seam, state, asked, options)) as DeciderResult<ChoiceAnswer<K>>;
    },
    async score(seam, state, question, options) {
      return single(await ask(seam, state, { answer: { type: "score", instructions: question.instructions, levels: question.levels } }, options));
    },
    async yesNo(seam, state, instructions, options) {
      return single(await ask(seam, state, { answer: { type: "yesno", instructions } }, options));
    },
    async testKey(input = {}, options = {}) {
      try {
        const cfg = deps.config();
        // A draft or saved own key goes to Jev (or decider.baseUrl); with
        // neither, Cloud Pro's included token goes to its relay.
        // With a local source chosen and no draft, the same tiny call goes
        // to that source (#8129); when it is no longer announced there is
        // nothing to reach.
        if (deciderProvider(cfg) === "off") return { ok: false, reason: "disabled" };
        const account = deciderAccount(cfg, "keyCheck", input.key, false);
        if (!account) return { ok: false, ...(deciderProvider(cfg) === "local" && !input.key?.trim() ? { provider: "local" as const, reason: "unreachable" as const } : { reason: "no_key" as const }) };
        const questions = { answer: { type: "yesno" as const, instructions: KEY_CHECK_QUESTION } };
        if (account.included && !relayAccepts("keyCheck", KEY_CHECK_STATE, questions)) return { ok: false, reason: "misconfigured" };
        return single(await send("keyCheck", account, KEY_CHECK_STATE, questions, { timeoutMs: KEY_CHECK_TIMEOUT_MS, ...options }));
      } catch {
        return { ok: false, reason: "malformed" };
      }
    },
  };
}
