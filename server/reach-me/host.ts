// ── "Me joindre" (server/reach-me/, 2026-10-26) ─────────────────────────
// The bot reaches the person outside the app when a card waits on them, by
// the channels and hours they chose for THAT bot, and the card is answered
// from there with the same click as in the app. The stores, the channels and
// the Grok bridge live here; server/index.ts builds them with its singletons
// (server/host/README.md, rule 1) and keeps the route wiring at its place.
import { handleBridgePhone } from "../grok-bridge/phone.ts";
import { bridgeTurnOptions } from "../grok-bridge/bridge-turn.ts";
import { GrokBridgeOutbound } from "../grok-bridge/outbound.ts";
import { GrokBridgeSecrets } from "../grok-bridge/secrets.ts";
import { GrokBridgeService } from "../grok-bridge/service.ts";
import { GrokBridgeStore } from "../grok-bridge/store.ts";
import { isPrincipalId } from "../auth/principals.ts";
import { createReachCodeStore, createReachMeStore } from "./store.ts";
import { ReachMe } from "./service.ts";
import { ReachMeSecrets } from "./secrets.ts";
import { createSmsChannel } from "./sms.ts";
import { ReachTelegram, telegramTeamRooms } from "./telegram.ts";
import { ReachWhatsApp } from "./whatsapp.ts";
import { ReachTeamsChannel } from "./teams-channel.ts";
import { ReachTeams, REACH_TEAMS_RUN_NAME, REACH_TEAMS_WEBHOOK } from "./teams.ts";
import { setReachMeSmsHandler } from "./inbound.ts";
import type { BotRecord, Message, Store } from "../store.ts";
import type { PrincipalRegistry } from "../auth/principals.ts";
import type { SignalLedger } from "../proactive/signal-ledger.ts";
import type { PersonSignalGate } from "../../shared/signal-levels.ts";
import type { PushHub } from "../push/hub.ts";
import type { VaultKeySource } from "../mcp/mcp-oauth.ts";
import type { PerspicaxMcp } from "../perspicax/perspicax-mcp.ts";
import type { RoutineManager } from "../routines/routines.ts";
import type { WebhookIngress } from "../triggers/webhook-ingress.ts";
import type { IdentityConfig } from "../auth/oidc-login.ts";
import type { StartTurnOptions } from "../index-leaves/startTurnOptions.ts";
import type { ReachCodeStore, ReachMeStore } from "./store.ts";
import type { ReachMeDeps } from "./service.ts";
import type { ReachSmsDeps } from "./sms.ts";

export interface ReachMeHostDeps {
  /** The server's identity (solo or organization). */
  identity: IdentityConfig;
  store: Store;
  /** The person on a solo server. */
  localPrincipalId: () => string;
  dataDir: string;
  vaultKeySource: () => VaultKeySource;
  /** The bot whose card waits (the Primary Bot's reading). */
  botForApproval: (threadId: string, message: Message) => BotRecord | undefined;
  cardAnswererId: (bot: BotRecord, threadId: string | undefined, card: { destinationAnswerer?: unknown } | null | undefined) => string;
  /** As "Me joindre" names the person of a bot card. */
  reachMePerson: (person: string) => string;
  groupVisible: (room: { id?: unknown }, viewerId: string | undefined) => boolean;
  groupPostAllowed: (group: { id?: unknown; humanIds?: string[]; section?: unknown; peopleDm?: boolean }, viewerId: string | undefined) => boolean;
  effectiveBotOwner: (bot: { ownerUserId?: unknown }) => string;
  conversationOrStart: (bot: BotRecord, person?: string) => string | null | undefined;
  startTurn: (botId: string, text: string, opts?: StartTurnOptions) => Promise<unknown>;
  /** The admin's Grok bridge switch (#2193). */
  grokBridgeAllowed: () => boolean;
  reachMeLanguage: ReachMeDeps["language"];
  reachMeVoice: ReachSmsDeps["voice"];
  reachMeCard: ReachMeDeps["card"];
  reachMeRespond: ReachMeDeps["respond"];
  reachMeAudit: ReachMeDeps["audit"];
  /** phone_call_owner (#2194): filled here, read by the phone routes. */
  ownerCallLookup: {
    smsNumber?: (principalId: string, botId: string) => string | undefined;
    /** Every number that person gave as their own, whichever bot it was for (index-leaves/outsideVoice.ts). */
    numbersOf?: (principalId: string) => (string | undefined)[];
    voiceLine?: (turn: { threadId: string; generation: string; botId: string }) => Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
  };
  /** Late-bound: linked at boot, null until then. */
  perspicaxMcp: () => PerspicaxMcp | null;
  routines: () => RoutineManager | null;
  principals: PrincipalRegistry;
  pushHub: PushHub;
  signalGate: PersonSignalGate;
  signalLedger: SignalLedger;
  /** Late-bound: the webhook receiver starts before WhatsApp answers. */
  webhookIngress: () => WebhookIngress | null;
  webhookPublicUrl: string;
}

export interface ReachMeHost {
  reachMeAnswerer: (threadId: string, requestId: string) => string | null;
  reachMeSettings: ReachMeStore;
  reachMeCodes: ReachCodeStore;
  reachMeSecrets: ReachMeSecrets;
  reachMeTelegram: ReachTelegram;
  reachMeTeamsChannel: ReachTeams;
  /** A Teams channel's webhook (one way). */
  reachMeChannelPost: ReachTeamsChannel;
  /** "Me joindre" by WhatsApp: its webhook rides the webhook receiver, which starts first. */
  reachMeWhatsApp: ReachWhatsApp | null;
  reachMeService: ReachMe | null;
  reachMeTeams: ReachTeams | null;
  grokBridgeStore: GrokBridgeStore;
  grokBridgeSecrets: GrokBridgeSecrets;
  grokBridgeService: GrokBridgeService;
}

/** "Me joindre" (server/reach-me/): set once its channels exist, further down. */
export function createReachMeHost(deps: ReachMeHostDeps): ReachMeHost {
  let reachMeService: ReachMe | null = null;
  let reachMeTeams: ReachTeams | null = null;
  /** An open question or approval card, as "Me joindre" names it. */
  function reachMeAnswerer(threadId: string, requestId: string): string | null {
    const message = deps.store.messagesFor(threadId).find((row) => row.card?.requestId === requestId);
    const bot = message ? deps.botForApproval(threadId, message) : undefined;
    return bot && message?.card ? deps.reachMePerson(deps.cardAnswererId(bot, threadId, message.card)) : null;
  }
  /** The click, replayed with the person's own session (the Primary Bot's
   * replay of sagax_approvals, server/approvals/primary-approvals.ts). */
  /** One Perspicax Voice tool for the person, outside any turn: their own
   * main connection through the routine delegation. */
  const reachMeSettings = createReachMeStore(deps.dataDir);
  // phone_call_owner (#2194): resolve the person's verified number from Reach me
  deps.ownerCallLookup.smsNumber = (principalId, botId) => reachMeSettings.effective(principalId, botId).smsNumber;
  deps.ownerCallLookup.numbersOf = (principalId) => reachMeSettings.entriesOf(principalId).map((entry) => entry.settings.smsNumber);
  deps.ownerCallLookup.voiceLine = async (turn) => {
    const mcp = deps.perspicaxMcp();
    if (!mcp) return { ok: false, error: "Perspicax is not linked on this server" };
    const answer = await mcp.callTool({ ...turn, name: "voice_line", args: {} });
    if (!answer.ok) return { ok: false, error: answer.error };
    if (answer.isError) return { ok: false, error: typeof answer.value === "string" ? answer.value : "voice_line refused" };
    return { ok: true, value: answer.value };
  };
  const reachMeCodes = createReachCodeStore(deps.dataDir);
  const reachMeSecrets = new ReachMeSecrets(deps.dataDir, deps.vaultKeySource);
  // Per-person Grok bridge (#2193): sealed key, outbound queue, unified chat.
  const grokBridgeStore = new GrokBridgeStore(deps.dataDir);
  const grokBridgeSecrets = new GrokBridgeSecrets(deps.dataDir, deps.vaultKeySource);
  const grokBridgeOutbound = new GrokBridgeOutbound({ store: grokBridgeStore });
  const grokBridgeService = new GrokBridgeService(
    grokBridgeStore,
    grokBridgeSecrets,
    grokBridgeOutbound,
    { allowed: () => deps.grokBridgeAllowed() },
    {
      async postToUnifiedChat({ personId, botLabel, bridgeThreadId, prompt }) {
        const target = deps.store.bots.find((bot) => {
          if (bot.hidden || bot.temporary?.archived) return false;
          const name = (bot.name ?? "").trim().toLowerCase();
          const id = bot.id.toLowerCase();
          const want = botLabel.trim().toLowerCase();
          if (name !== want && id !== want) return false;
          if (deps.identity.kind === "perspicax") {
            const owner = deps.effectiveBotOwner(bot).trim().toLowerCase();
            return !owner || owner === personId.trim().toLowerCase();
          }
          return true;
        });
        if (!target) return { ok: false as const, status: 404, error: `No Sagax bot named ${botLabel} for this person.` };
        const threadId = deps.conversationOrStart(target, personId);
        if (!threadId) return { ok: false as const, status: 502, error: "A conversation with this bot could not be opened." };
        grokBridgeStore.mapThread(personId, bridgeThreadId, threadId);
        const message = deps.store.appendMessage(threadId, {
          role: "user",
          kind: "text",
          text: prompt,
          aiClient: true, provenance: "person",
        });
        // Start a turn so the bot answers in the unified chat. The person's own
        // turn (M-20261129-037, lot 5, #6559): the same computers, computer
        // choice and device tools as a turn they type in the app, under the
        // same per-device rules (D-20261129-009); its cards go to their phone
        // and watch. The fence above still says the words are never a GO.
        void deps.startTurn(target.id, prompt, bridgeTurnOptions(threadId, message, personId)).catch(() => undefined);
        return { ok: true as const, sagaxThreadId: threadId };
      },
      // P3: phone tasks from a linked Grok. Opt-ins skip owner cards;
      // third-party always needs a card. Handlers place via place_phone_call
      // path when wired; otherwise the unified chat carries the request.
      async handlePhone({ personId, envelope, sagaxThreadId }) {
        return handleBridgePhone({
          personId,
          envelope,
          sagaxThreadId,
          store: grokBridgeStore,
          deps: {
            ownerNumber: (id) => {
              try {
                const bots = deps.store.bots.filter((bot) => {
                  if (bot.hidden || bot.temporary?.archived) return false;
                  if (deps.identity.kind !== "perspicax") return true;
                  return deps.effectiveBotOwner(bot).trim().toLowerCase() === id.trim().toLowerCase();
                });
                for (const bot of bots) {
                  const settings = reachMeSettings.get(id, bot.id);
                  const number = typeof settings?.smsNumber === "string" ? settings.smsNumber.trim() : "";
                  if (number) return number;
                }
              } catch { /* reach-me may not be ready */ }
              return null;
            },
          },
        });
      },
    },
  );
  const reachMeTelegram = new ReachTelegram({
    settings: reachMeSettings,
    secrets: reachMeSecrets,
    waiting: (person, botId) => reachMeCodes.list().some((code) => code.person === person && code.botId === botId && code.channels.includes("telegram")),
    onReply: (person, text) => reachMeService!.handleReply({ channel: "telegram", person, text }),
    language: deps.reachMeLanguage, teams: telegramTeamRooms({ store: deps.store, bot: (id) => Boolean(deps.store.bot(id)), mayPost: (room, person) => { const viewer = deps.identity.kind === "perspicax" ? person : undefined; return deps.groupVisible(room, viewer) && deps.groupPostAllowed(room, viewer); } })
  });
  const reachMeTeamsChannel = new ReachTeams({
    codes: reachMeCodes,
    runBot: (person, botId) => {
      const own = (bot: BotRecord) => deps.reachMePerson(deps.effectiveBotOwner(bot) || deps.localPrincipalId()) === person;
      const bot = deps.store.bot(botId);
      if (bot && own(bot)) return bot.id;
      return deps.store.bots.find((candidate) => candidate.chiefOfStaff && !candidate.temporary && own(candidate))?.id ?? null;
    },
    reachesTeams: () => "unknown",
    startRun: ({ botId, prompt, deliveryId }) => {
      const manager = deps.routines();
      if (!manager) return { ok: false, reason: "routines are not ready" };
      try {
        const run = manager.enqueueWebhook({ webhookId: REACH_TEAMS_WEBHOOK, webhookName: REACH_TEAMS_RUN_NAME, prompt, botId, runOn: "maus", deliveryId, receivedAt: Date.now() });
        return { ok: true, runId: run.id };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message.slice(0, 120) : "could not queue the run" };
      }
    },
    runForThread: (threadId) => {
      const run = deps.routines()?.runForThread(threadId);
      return run ? { id: run.id, ...(run.webhookId ? { webhookId: run.webhookId } : {}), status: run.status, ...(run.output ? { output: run.output } : {}) } : null;
    },
    personEmails: (person) => {
      const email = deps.identity.kind === "perspicax" ? deps.principals.byId(person)?.email : undefined;
      return email ? [email] : [];
    },
    onReply: (person, text) => reachMeService!.handleReply({ channel: "teams", person, text }),
    failed: (person, botId, threadId, reason) => deps.reachMeAudit({ person, botId, threadId, channel: "teams", action: "send_failed", reason })
  });
  reachMeTeams = reachMeTeamsChannel;
  const reachMeWhatsApp = new ReachWhatsApp({
    settings: reachMeSettings,
    secrets: reachMeSecrets,
    onReply: (person, text, from) => reachMeService!.handleReply({ channel: "whatsapp", person, text, from }),
    language: deps.reachMeLanguage,
    // Meta reaches the webhook receiver only at its public URL (SAGAX_WEBHOOK_PUBLIC_URL)
    webhookBase: () => deps.webhookIngress() ? { url: deps.webhookIngress()!.baseUrl, public: Boolean(deps.webhookPublicUrl) } : null
  });
  const reachMeChannelPost = new ReachTeamsChannel({ secrets: reachMeSecrets, language: deps.reachMeLanguage });
  reachMeService = new ReachMe({
    settings: reachMeSettings,
    codes: reachMeCodes,
    channels: {
      sms: createSmsChannel({
        settings: reachMeSettings,
        linked: (person) => deps.identity.kind === "perspicax" && Boolean(deps.perspicaxMcp()) && isPrincipalId(person),
        voice: deps.reachMeVoice
      }),
      teams: reachMeTeamsChannel.channel(),
      teamschannel: reachMeChannelPost.channel(),
      telegram: reachMeTelegram.channel(),
      whatsapp: reachMeWhatsApp.channel()
    },
    card: deps.reachMeCard,
    answerer: reachMeAnswerer,
    respond: deps.reachMeRespond,
    push: (message) => deps.pushHub.submit(message),
    language: deps.reachMeLanguage,
    audit: deps.reachMeAudit,
    // #4250: reminder clocks and notices sent, in the person's signal ledger
    signals: deps.signalLedger,
    // #4250 (S2): the person's one quiet-hours setting and channels per level
    attention: (person) => deps.signalGate.attention(person)
  });
  setReachMeSmsHandler((input) => reachMeService!.handleReply({ channel: "sms", person: deps.reachMePerson(input.ownerPrincipalId), text: input.text, from: input.from }));
  setInterval(() => {
    try {
      reachMeService?.tick();
      reachMeTeams?.tick();
    } catch { /* a minute later */ }
  }, 60_000).unref();
  // Telegram links still waiting after a restart: look again
  if (reachMeSettings.telegramLinks().length) reachMeTelegram.ensurePolling();
  return { reachMeAnswerer, reachMeSettings, reachMeCodes, reachMeSecrets, reachMeTelegram, reachMeTeamsChannel, reachMeChannelPost, reachMeWhatsApp, reachMeService, reachMeTeams, grokBridgeStore, grokBridgeSecrets, grokBridgeService };
}
