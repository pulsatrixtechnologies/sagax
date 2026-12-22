// A record's window outside the app (M-20261210-006), both ends of it.
//
// RecordOwnWindowView is the page of the desktop window
// (`/artifact-window#…&artifact=record:window:<key>`, ArtifactStandaloneWindow.tsx):
// the same record window as inside the app (OpenRecordCard, RecordCard,
// RecordWindow), same reads as the signed-in person, its frame filling the
// window. Its tabs, field edits, notes, refresh, copy and the records it names
// (opened in this window, with its back arrow, as inside) are the record
// window's own. Schedule me and Dispatch go through this window's store as they
// do inside. Ask, Connect, Sign in and « Put back in the app » are the main
// window's: this window brings it forward and tells it
// (src/lib/record-own-windows.ts). Its close closes the window.
//
// RecordOwnWindowsHost is the main window's side, beside the artifacts' host:
// it opens the kept records' windows again at start (D-20261209-042), forgets
// one the person closed, and answers what a record's window asks.
import { RowMessage } from "@/lib/pressed-message";
import { fadeOwnWindow } from "@/lib/morph-transition";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { OpenRecordCard, RecordLink, type RecordWindowOwnWindow } from "@/components/RecordLink";
import { RecordSheetHoldContext, useRecordSheetHold } from "@/components/record-window/RecordSheet";
import { focusComposer } from "@/lib/composer-focus";
import { appendComposerDraft } from "@/lib/drafts";
import { t } from "@/lib/i18n";
import { recordAskBot } from "@/lib/record-ask-bot";
import {
  closeReturnedRecordWindow,
  followSkinAcrossWindows,
  forgetRecordOwnWindow,
  isRecordWindowId,
  listenRecordWindowMessages,
  listenRecordWindowRequests,
  openRecordInOwnWindow,
  pendingRecordWindowRequest,
  postRecordWindowMessage,
  recordOwnWindow,
  recordWindowId,
  recordWindowPersonId,
  recordWindowReady,
  recordWindowTitle,
  settleRecordWindowRequest,
  syncRecordOwnWindowsPerson,
  retitleRecordOwnWindow,
  showMainWindow,
  type RecordOwnWindow,
} from "@/lib/record-own-windows";
import { signInAgainPath } from "@/lib/sign-in-again";
import { useShowThreads } from "@/lib/thread-preferences";
import { openBotThread, useStoreOptional } from "@/state/store";
import { recordMarkdown, type RecordRef } from "../../../shared/record-cards";

/** The page of a record's own desktop window. */
export function RecordOwnWindowView({ windowId }: { windowId: string }) {
  const store = useStoreOptional();
  // labels, titles and the conversation id stay unread until the server has named this person
  const personId = recordWindowPersonId(store?.state.config?.viewer?.principalId);
  if (!personId) return <main data-record-own-window-pending="" className="h-dvh bg-app" />;
  if (windowId !== recordWindowId(personId)) return <MissingRecordWindow />;
  return <OwnedRecordWindow key={windowId} windowId={windowId} personId={personId} />;
}

function MissingRecordWindow() {
  return (
    <main role="status" data-record-own-window-missing="" className="flex h-dvh items-center justify-center bg-app px-6 text-center text-[13px] text-ink-secondary">
      {t("recordCard.ownWindow.missing")}
    </main>
  );
}

function OwnedRecordWindow({ windowId, personId }: { windowId: string; personId: string }) {
  const store = useStoreOptional();
  const [entry, setEntry] = useState(() => recordOwnWindow(windowId, personId));
  const [root, setRoot] = useState(entry);
  if (!root && entry) setRoot(entry);
  const sheetHold = useRecordSheetHold();
  const { request: askSheet } = sheetHold;
  useEffect(() => {
    const take = () => {
      const next = pendingRecordWindowRequest(personId);
      if (!next) return;
      askSheet((taken) => {
        if (!settleRecordWindowRequest(next, taken !== false) || taken === false) return;
        setEntry(next);
        postRecordWindowMessage({ type: "title", windowId, stamp: next.at, title: next.title });
      });
    };
    const stop = listenRecordWindowRequests(personId, take);
    take();
    return stop;
  }, [windowId, personId, askSheet]);
  const [surface, surfaceBot] = (entry?.draftId ?? "").split(":");
  // Ask writes in the conversation the record was opened from; a conversation whose bot is gone
  // takes nothing, and the action is not offered (as inside, a record named nowhere has none)
  const conversationGone = surface === "bot" && Boolean(store?.state.bots?.length) && !store?.state.bots?.some((bot) => bot.id === surfaceBot);
  const askBot = recordAskBot(store, entry?.draftId, entry?.messageId);
  const posted = useRef({ shown: false, title: entry?.title ?? "", stamp: entry?.at });
  // the skin chosen in the app's window, worn here at once
  useEffect(() => followSkinAcrossWindows(), []);
  const ready = Boolean(root && entry);
  const frame = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (ready) fadeOwnWindow(frame.current); }, [ready]);
  useEffect(() => { if (ready) recordWindowReady(); }, [ready]);
  if (!root || !entry) return <MissingRecordWindow />;
  const stamp = entry.at;
  const closeWindow = () => sheetHold.request((taken) => { if (taken !== false) window.close(); });
  const ownWindow: RecordWindowOwnWindow = {
    detached: true,
    back: (target) => sheetHold.request((taken) => {
      if (taken === false) return;
      showMainWindow();
      postRecordWindowMessage({ type: "return", windowId, stamp, record: target.ref, label: target.label });
    }),
    onShown: (target) => {
      const title = recordWindowTitle(target.card, { kind: target.kindName, label: target.label });
      document.title = title;
      if (!posted.current.shown) {
        posted.current.shown = true;
        postRecordWindowMessage({ type: "shown", windowId, stamp });
      }
      if (title !== posted.current.title || stamp !== posted.current.stamp) {
        posted.current.title = title;
        posted.current.stamp = stamp;
        postRecordWindowMessage({ type: "title", windowId, stamp, title });
      }
    },
  };
  return (
    <RecordSheetHoldContext.Provider value={sheetHold.hold}>
      <main ref={frame} data-record-own-window={windowId} className="relative h-dvh min-h-0 overflow-hidden bg-app text-ink">
        <OpenRecordCard
          record={root.record}
          label={root.label}
          arrive={entry.at !== root.at ? { ref: entry.record, label: entry.label, at: entry.at } : undefined}
          pinned
          pin={() => {}}
          onClose={closeWindow}
          onAsk={entry.draftId && !conversationGone ? (ref, words) => {
            showMainWindow();
            postRecordWindowMessage({ type: "ask", windowId, stamp, record: ref, label: words });
          } : undefined}
          onConnect={() => { showMainWindow(); postRecordWindowMessage({ type: "connect", windowId, stamp }); }}
          onSignIn={() => { showMainWindow(); postRecordWindowMessage({ type: "sign-in", windowId, stamp }); }}
          onBotAsk={askBot}
          ownWindow={ownWindow}
        />
      </main>
    </RecordSheetHoldContext.Provider>
  );
}

/** A record put back in the app: the same window a chip opens, opened at once,
 * its chip unseen (the record may not be named in the conversation on screen). */
interface Returned {
  key: number;
  owner: string;
  record: RecordRef;
  label: string;
  draftId?: string;
  messageId?: string;
}

/** Main window: the records' own windows, from this side. */
export function RecordOwnWindowsHost() {
  const store = useStoreOptional();
  const showThreads = useShowThreads();
  const personId = recordWindowPersonId(store?.state.config?.viewer?.principalId);
  const [returned, setReturned] = useState<Returned | null>(null);
  const now = useRef({ store, showThreads, personId });
  now.current = { store, showThreads, personId };
  const previousPerson = useRef<string | null>(null);

  // the signed-in person's windows come back without the focus (D-20261209-042);
  // a change of account closes the previous person's and does not reopen them
  useEffect(() => {
    const before = previousPerson.current;
    previousPerson.current = personId;
    syncRecordOwnWindowsPerson(personId, before);
    if (before && before !== personId) setReturned(null);
  }, [personId]);
  // the person closed one: it does not come back next start
  useEffect(() => window.ogb?.artifactWindow?.onClosed((detail) => {
    const person = now.current.personId;
    if (person && isRecordWindowId(detail?.artifactId)) forgetRecordOwnWindow(detail.artifactId, person);
  }), []);

  useEffect(() => window.ogb?.artifactWindow?.onRecordOpenRequest?.(async (request, botId) => {
    const person = now.current.personId;
    if (!person || recordWindowPersonId(request.personId) !== person) return "refused";
    const [surface, draftBot] = (typeof request.draftId === "string" ? request.draftId : "").split(":");
    if (request.draftId !== undefined && (surface !== "bot" || draftBot !== botId)) return "refused";
    return openRecordInOwnWindow({ ...request, personId: person });
  }), []);

  useEffect(() => listenRecordWindowMessages((message) => {
    const person = now.current.personId;
    // a window that is not this person's does not hand its record, title or conversation over
    const entry: RecordOwnWindow | null = person ? recordOwnWindow(message.windowId, person) : null;
    if (!person || !entry || message.stamp !== entry.at) return;
    if (message.type === "title") {
      retitleRecordOwnWindow(entry, message.title);
      return;
    }
    if (message.type === "return") {
      setReturned((before) => ({ key: (before?.key ?? 0) + 1, owner: person, record: message.record, label: message.label, ...(entry.draftId ? { draftId: entry.draftId } : {}), ...(entry.messageId ? { messageId: entry.messageId } : {}) }));
      closeReturnedRecordWindow(entry);
      return;
    }
    if (message.type === "connect") {
      now.current.store?.dispatch({ type: "togglePlugins", open: true, surface: "apps" });
      return;
    }
    if (message.type === "sign-in") {
      void signInAgainPath().then((path) => { if (path) window.location.assign(path); });
      return;
    }
    if (message.type !== "ask" || !entry?.draftId) return;
    // as Ask inside: the record in that conversation's composer, the composer focused; the
    // conversation is brought on screen first when it is a bot's and is not there
    const { store: current, showThreads: threadsShown } = now.current;
    const [surface, botId, threadId] = entry.draftId.split(":");
    const bot = surface === "bot" ? current?.state.bots?.find((one) => one.id === botId) : undefined;
    appendComposerDraft(entry.draftId, `${recordMarkdown(message.label, message.record)} `);
    if (bot && current && (current.state.selectedId !== bot.id || (threadId && bot.threadId !== threadId))) {
      openBotThread(current.dispatch, bot, threadId || bot.threadId, threadsShown);
    }
    setTimeout(() => focusComposer(), 0);
  }), []);

  if (!returned || returned.owner !== personId) return null;
  return (
    <span hidden data-record-returned="">
      <RowMessage value={returned.messageId}>
        <RecordLink key={returned.key} record={returned.record} draftId={returned.draftId} openPinned onClosed={() => setReturned(null)}>
          {returned.label}
        </RecordLink>
      </RowMessage>
    </span>
  );
}
