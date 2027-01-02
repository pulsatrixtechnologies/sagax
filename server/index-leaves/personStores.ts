// What account deletion asks of the running server: its own store instances for
// the inventory (server/people/account-erasure.ts), what is read before a
// person's settings go, and the pass over the accounts already erased.
import { botTailscaleScope } from "../bots/bot-tailscale.ts";
import type { RoutineManager } from "../routines/routines.ts";
import type { WebhookManager } from "../triggers/webhooks.ts";
import { forgetPersonRefusals } from "../engines/engine-refusals.ts";
import { forgetMirrorMap } from "../memory/console-memory-mirror.ts";
import { offlineReturnStore } from "../offline-return-store.ts";
import type { PersonStores } from "../people/account-erasure.ts";
import { noteErasureReplayDone } from "../people/account-erasure-stops.ts";
import { PendingErasures } from "../people/account-erasure-pending.ts";
import { personGone } from "../people/person-gone.ts";
import { chatFollowups, contentKeysOf, settleChatFollowups } from "../messages/message-db.ts";
import { personalProfilePartition, personSettingsPrincipal } from "../people/person-settings.ts";
import { forgetPersonSectionContexts } from "../rooms/section-context.ts";
import { forgetToolKeepPerson } from "../tools/tool-keep.ts";
import { browserSessionId } from "../browser/browser-engine.ts";
import { attachmentInUse } from "./attachmentSeenBy.ts";
import { keysWaiting } from "./erasePersonDataNow.ts";
import { onKeyWaitRetry } from "../encryption/content-at-rest.ts";

export type Host = Record<string, any>;

/** The stores the server built itself; the rest of PersonStores comes from here. */
type ServerStores = Omit<PersonStores,
  "closeBrowserSession" | "leaveTailnet" | "offlineReturns" | "sectionContexts" | "toolKeep" | "consoleMirror"
  | "engineRefusals" | "marketplaces" | "attachmentReferenced" | "signIns" | "routines" | "webhooks"> & {
  routineManager: Pick<RoutineManager, "listRoutines" | "remove" | "clearRuns">;
  webhookManager: Pick<WebhookManager, "list" | "remove">;
};

/** The routines of their bots, with their runs. A routine on another person's
 * bot stays, even one that runs as them: that is whoever edited it last. */
function routinesOf(manager: ServerStores["routineManager"]): PersonStores["routines"] {
  return {
    removeForBots(botIds) {
      const theirs = (row: { botId?: string }) => row.botId !== undefined && botIds.has(row.botId);
      for (const routine of manager.listRoutines().filter(theirs)) manager.remove(routine.id);
      manager.clearRuns(theirs);
    },
  };
}

export function createPersonStores(getHost: () => Host, serverStores: () => ServerStores) {
  /** A browser session whose profile is removed: closed, its saved state with it. */
  function forgetBrowserSession(session: string): Promise<unknown> {
    const cleanup = getHost().browserProfileCleanup;
    cleanup.usedBrowserSessions.delete(session);
    cleanup.browserSessionBots.delete(session);
    cleanup.browserLive.closeForSession(session);
    cleanup.browserNetworkDebug.clearSession(session);
    const engine = cleanup.browserEngineStatus();
    if (engine.kind !== "ready") return Promise.resolve();
    return cleanup.clearBrowserSessionState(engine.binaryPath, session, { env: { PATH: cleanup.augmentedPath() }, encryptionKey: cleanup.browserEngineEncryptionKey() })
      .then((closed: boolean) => (closed ? cleanup.browserRuntime.close(session) : undefined))
      .catch(() => undefined);
  }

  /** A removed profile of a person's own settings. */
  function forgetBrowserProfile(principalId: string, profileId: string): Promise<unknown> {
    return forgetBrowserSession(browserSessionId("", personalProfilePartition(principalId, profileId)));
  }

  function personalBrowserProfileIds(principalId: string): string[] {
    const owner = personSettingsPrincipal(principalId);
    return owner ? getHost().personSettings.get(owner).browserProfiles.map((profile: { id: string }) => profile.id) : [];
  }

  function personToolServers(): string[] {
    return [...Object.keys(getHost().cfg.mcpServers ?? {}), "perspicax"];
  }

  function personStores(): PersonStores {
    const host = getHost();
    const { routineManager, webhookManager, ...stores } = serverStores();
    return {
      ...stores,
      routines: routinesOf(routineManager),
      // bot deletion only turns their bots' triggers off
      webhooks: { removeForBots: (botIds) => { for (const trigger of webhookManager.list().filter((row) => botIds.has(row.botId))) webhookManager.remove(trigger.id); } },
      closeBrowserSession: forgetBrowserSession,
      // leaving is best effort: the sealed credentials go with their folder
      leaveTailnet: (person) => {
        const scope = botTailscaleScope(true, person);
        return scope ? host.botTailscaleService.clear(scope).catch(() => console.warn("account deletion: the tailnet was not left")) : undefined;
      },
      offlineReturns: offlineReturnStore(host.DATA_DIR),
      sectionContexts: { forgetPerson: forgetPersonSectionContexts },
      toolKeep: { forgetPerson: forgetToolKeepPerson },
      consoleMirror: { forgetPerson: forgetMirrorMap },
      engineRefusals: { forgetPerson: forgetPersonRefusals },
      marketplaces: { forgetPerson: async (person) => { await host.pluginMarketplaces.forgetPerson(person); await host.orgCapabilityMarkets.forgetPerson(person); } },
      attachmentReferenced: (name) => attachmentInUse(host, name),
      signIns: { forgetPerson: (person) => { host.engineLogins?.clearAll(person); host.personOAuthManagers.delete(person); } },
    };
  }

  /** After an at-rest pass that tried again the keys a deletion could not destroy yet (destroyKeysSetAside). With the
   * keys gone, a deletion that had nothing else left is complete, their account in use again or not. Another one runs
   * again with what it read; there, an account in use again is left to the next start. */
  function finishKeyErasures(): void {
    const host = getHost();
    const pending = new PendingErasures(host.DATA_DIR);
    for (const person of pending.keys()) if (!host.personErasures.has(person) && !contentKeysOf(person, true)) pending.keysGone(person);
    for (const person of keysWaiting) {
      if (host.personErasures.has(person) || host.principals.byId(person)?.erasedAt === undefined || contentKeysOf(person, true)) continue;
      keysWaiting.delete(person);
      void host.deletePersonData(person).catch(host.reportBackgroundError);
    }
  }

  /** Once per start: a deletion a stop of the server cut goes on from what it kept
   * (server/people/account-erasure-pending.ts), and an account erased by an earlier release loses what that
   * release left behind (the same deletion again; it finds nothing else). */
  async function eraseAccountsAlreadyErased(): Promise<void> {
    const host = getHost();
    onKeyWaitRetry(finishKeyErasures);
    const pending = new PendingErasures(host.DATA_DIR);
    if (pending.keys().length) console.warn(`account deletion: the content keys of ${pending.keys().length} deleted account(s) still wait to be destroyed; it is tried again`);
    for (const person of pending.people()) {
      // marked erased already: the pass below takes it
      if (host.principals.byId(person)?.erasedAt !== undefined) continue;
      await host.deletePersonData(person).catch(host.reportBackgroundError);
    }
    for (const person of host.principals.list()) {
      // a sign-in since the list was read means the account is in use again
      if (host.principals.byId(person.id)?.erasedAt === undefined) continue;
      await host.deletePersonData(person.id).catch(host.reportBackgroundError);
    }
    noteErasureReplayDone();
  }

  /** At a start, before the queue is read back: the words still waiting from
   * a person whose account is gone are neither run nor posted. */
  function dropWaitingWordsOfPeopleGone(): void {
    const host = getHost() as Host & Parameters<typeof personGone>[0];
    const gone = chatFollowups().filter((row) => {
      // a 1:1 row also keeps whom it speaks for (server/turns/steer-queue.ts)
      const { sender, speaker } = row.payload as typeof row.payload & { speaker?: { principalId?: string } };
      return personGone(host, sender?.id) || personGone(host, speaker?.principalId);
    });
    settleChatFollowups(gone.map((row) => row.id), null);
  }

  return { forgetBrowserSession, forgetBrowserProfile, personalBrowserProfileIds, personToolServers, personStores, eraseAccountsAlreadyErased, dropWaitingWordsOfPeopleGone };
}
