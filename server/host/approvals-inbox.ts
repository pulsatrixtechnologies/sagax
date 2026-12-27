import type { PersonSignalGate } from "../../shared/signal-levels.ts";
import { inboxDecisionVisible, inboxJournalExport } from "../approvals/inbox-activity.ts";
import { readDecisions, readSealedChain } from "../decision-log.ts";
import type { PersonSettingsStore } from "../people/person-settings.ts";
import { createApprovalsInboxRoutes, type ApprovalsInboxDeps, type InboxViewer } from "../routes/approvals-inbox.ts";
import type { RouteHandler } from "../routes/table.ts";
import type { Store } from "../store.ts";
import type { OpenCardsRecheck, WaitingKeyedCard } from "../widgets/open-cards-recheck.ts";

interface InboxHostDeps extends Pick<ApprovalsInboxDeps, "viewer" | "pending" | "messages" | "history" | "journal" | "testRule" | "scopes" | "answer" | "settle" | "lostAccess"> {
  dataDir: string;
  store: Pick<Store, "bot" | "isConfidentialThread">;
  shared(): boolean;
  ownsActivity(viewer: InboxViewer, botId: string | undefined, threadId: string): boolean;
  personSettings: Pick<PersonSettingsStore, "get" | "setIgnoredApproval" | "dropAnsweredIgnored">;
  openCardsRecheck: Pick<OpenCardsRecheck, "listRead">;
  recheckRoutineCards(): void;
  waitingKeyedCards(person: string, botId?: string): readonly WaitingKeyedCard[];
  signalGate: Pick<PersonSignalGate, "peekHeld" | "clearHeldUpTo">;
  reachMePerson(person: string): string;
}

export function createInboxRoute(deps: InboxHostDeps): RouteHandler {
  return createApprovalsInboxRoutes({
    viewer: deps.viewer,
    pending: deps.pending,
    messages: deps.messages,
    history: deps.history,
    journal: deps.journal,
    testRule: deps.testRule,
    scopes: deps.scopes,
    answer: deps.answer,
    settle: deps.settle,
    lostAccess: deps.lostAccess,
    // #4438: only an opened view rechecks its person's stale bot cards.
    recheck: (viewer, opened, botId) => {
      deps.recheckRoutineCards();
      deps.openCardsRecheck.listRead(opened, (only) => deps.waitingKeyedCards(viewer.principalId, only), botId);
    },
    sealedJournal: (_auth, viewer) => {
      const chain = readSealedChain(deps.dataDir);
      if (!deps.shared()) return chain;
      return inboxJournalExport(chain, readDecisions(deps.dataDir, Infinity), (row) =>
        inboxDecisionVisible(row, viewer.principalId,
          (botId, threadId) => deps.ownsActivity(viewer, botId, threadId),
          (threadId) => deps.store.isConfidentialThread(threadId)));
    },
    ignored: (viewer) => deps.personSettings.get(viewer.principalId).ignoredApprovals ?? [],
    setIgnored: (viewer, key, ignored) => deps.personSettings.setIgnoredApproval(viewer.principalId, key, ignored),
    pruneIgnored: (viewer, openKeys) => deps.personSettings.dropAnsweredIgnored(viewer.principalId, new Set(openKeys)),
    // #4233: Today and the brief look up and clear the same held signals.
    held: (_auth, viewer) => deps.signalGate.peekHeld(deps.reachMePerson(viewer.principalId)).map((item) => {
      const botName = item.botId ? deps.store.bot(item.botId)?.name : undefined;
      return botName ? { ...item, botName } : item;
    }),
    readHeld: (_auth, viewer, upTo) => deps.signalGate.clearHeldUpTo(deps.reachMePerson(viewer.principalId), upTo),
  });
}
