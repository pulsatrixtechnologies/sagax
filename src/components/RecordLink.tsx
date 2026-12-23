// A record of a connected product in a bot's message (#4507): the chip, and
// the card it opens. The chip is the pill GitHub references wear
// (ref-pill.ts) with the product's mark; the card is the existing HoverCard
// (LinkHoverCard.tsx) asking for its pin, its warm switch and its motion, and
// placed in the window: the opened card is the record window, which places
// itself in the app's window (src/lib/record-window-layout.ts), never against
// its chip.
// Nothing here navigates, and the chip is a button with no address: the link's
// own scheme is never handed to the shell, shown in a status bar, copied as a
// link address or opened by a middle click (a thread reference is the same).
import { RowMessage } from "@/lib/pressed-message";
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { FileText } from "lucide-react";

import { RecordCard, RecordProductMark } from "@/components/RecordCard";
import { prefetchRecordDetail, useRecordDetail, WINDOW_OPEN_SECTIONS } from "@/components/useRecordDetail";
import { cn } from "@/lib/cn";
import { HoverCard } from "@/components/LinkHoverCard";
import { morphItemId } from "@/lib/morph-transition";
import { useProjectScheduleDisplay } from "@/lib/project-schedule-display";
import { REF_PILL_CLASS } from "@/components/ref-pill";
import { openExternalLink } from "@/lib/app-links";
import { focusComposer } from "@/lib/composer-focus";
import { appendComposerDraft } from "@/lib/drafts";
import { activeLocale, t } from "@/lib/i18n";
import { isGuid } from "@/lib/record-card-format";
import { signInAgainPath } from "@/lib/sign-in-again";
import { useSharedPersonProducts } from "@/lib/person-products";
import { findRecordKind, peekRecordCard, prefetchRecordCard, readRecordCard, recordKindName, SCHEDULE_ENTRY_KIND, useRecordCard } from "@/lib/record-cards";
import { placeRecordWindow, readRecordWindow, recordWindowBox, recordWindowType, recordWindowView } from "@/lib/record-window-layout";
import { RecordSheetHoldContext, useRecordSheetHold } from "@/components/record-window/RecordSheet";
import { TicketWindow } from "@/components/record-window/ticket/TicketWindow";
import { accountWindow } from "@/components/record-window/account/AccountWindow";
import type { AccountTab } from "@/components/record-window/account/account-model";
import { boardWindow, type BoardView } from "@/components/record-window/board/BoardWindow";
import { invoiceWindow, type InvoiceView } from "@/components/record-window/invoice/InvoiceWindow";
import { ProjectWindow } from "@/components/record-window/project/ProjectWindow";
import { isProjectRecord, useProjectDetail } from "@/components/record-window/project/project-detail";
import { usePluginWindow } from "@/components/record-window/plugins/PluginWindow";
import { useStoreOptional } from "@/state/store";
import { recordAskBot } from "@/lib/record-ask-bot";
import { RecordOwnWindowContext, type RecordOwnWindowScope } from "@/components/record-window/own-window-scope";
import { canOpenRecordInOwnWindow, recordWindowId, recordWindowPersonId, recordWindowTitle, requestRecordWindowOpen, whenRecordWindowShown } from "@/lib/record-own-windows";
import { recordKey, recordMarkdown, type RecordCard as Card, type RecordRef } from "../../shared/record-cards";

/** The text a link's children spell (a label is plain text). */
export function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (node && typeof node === "object" && "props" in node) return nodeText((node as { props: { children?: ReactNode } }).props.children);
  return "";
}

/** Open the record in its product: the kept card's address, else one read. */
async function openRecordInProduct(record: RecordRef): Promise<void> {
  const kept = peekRecordCard(record).answer;
  const answer = kept && "card" in kept ? kept : await readRecordCard(record);
  if ("card" in answer && answer.card.openUrl) await openExternalLink(answer.card.openUrl);
}

/** `draftId` is the composer of the surface the message is on (a bot's chat or
 * a room): "Ask" writes there; without one the action is not offered.
 * In the desktop app the chip opens the record outside the app, in its one
 * record window (D-20261210-023); a browser, iPhone and iPad open it inside.
 * `openPinned` opens the window inside as the chip's click does there (a record
 * put back from its own window, M-20261210-006); `onClosed` hears it close. */
export function RecordLink({ record, draftId, children, openPinned, onClosed }: { record: RecordRef; draftId?: string; children?: ReactNode; openPinned?: boolean; onClosed?: () => void }) {
  const products = useSharedPersonProducts();
  const { product, kind } = findRecordKind(products, record);
  const store = useStoreOptional();
  // The schedule card distinguishes a project booking from a service ticket or activity.
  // Other chips only read their cards on intent.
  const known = useRecordCard(record, { enabled: record.kind === SCHEDULE_ENTRY_KIND });
  const schedule = useProjectScheduleDisplay(record, known.card);
  const lang = activeLocale();
  const kindName = recordKindName(kind) ?? t("recordCard.kindFallback");
  const label = nodeText(children).trim();
  const text = schedule?.task ?? (label && !isGuid(label) ? label : kindName);
  const productInfo = product ? { name: product.name, ...(product.icon?.url ? { iconUrl: product.icon.url } : {}) } : undefined;
  const chipName = t(product ? "recordCard.chipName" : "recordCard.chipNameBare", { kind: kindName, number: text, product: product?.name ?? "" });
  // Schedule me and Dispatch the ticket go to the conversation the record was named in; in a room, to the
  // person's Primary Bot; with neither, they are not offered (nothing would take them)
  const messageId = useContext(RowMessage);
  const askBot = recordAskBot(store, draftId, messageId);
  const personId = recordWindowPersonId(store?.state.config?.viewer?.principalId);
  const openInDesktopWindow = personId !== null && canOpenRecordInOwnWindow();
  // a console that cannot serve cards: the chip reads as plain words. The same
  // button stays mounted, so an open card and the focus are not lost under it.
  const plain = known.miss?.state === "unavailable";
  // a sheet open in the window with a text half written holds the window's close: a click outside
  // it, another record opened in its place or its own cross asks the sheet's question first, and
  // takes the window when the person says so (M-20261129-033)
  const sheetHold = useRecordSheetHold();
  // the desktop app could not open the record window (too many windows open): that click opens it inside
  const insideOnce = useRef(false);
  const openOutside = () => {
    const kept = peekRecordCard(record).answer;
    // the first time, the window takes the size this kind's record window has inside the app
    const box = recordWindowBox(readRecordWindow(recordWindowType(record)), recordWindowView());
    const title = recordWindowTitle(kept && "card" in kept ? kept.card : null, { kind: kindName, label: text });
    return requestRecordWindowOpen({ personId: personId!, record, label: text, draftId, messageId, title, width: box.width, height: box.height });
  };

  return (
    <HoverCard
      kind="record-card"
      morphId={morphItemId("record", `${record.product}:${record.kind}:${record.id}`)}
      pinnable
      warm
      motion
      trigger="click"
      place={placeRecordWindow}
      label={t("recordCard.dialogName", { kind: kindName, number: text })}
      disabled={plain}
      guardClose={sheetHold.request}
      openPinned={openPinned}
      onClosed={onClosed}
      // the pointer resting on the chip warms what the window opens with: its card, and,
      // for a kind that opens a window, its counts and its first tab (M-20261129-031)
      onIntent={() => {
        prefetchRecordCard(record);
        // the card on hand says whether what was read of the record still answers
        const kept = peekRecordCard(record).answer;
        prefetchRecordDetail(record, kept && "card" in kept ? kept.card.dates?.updated : undefined);
      }}
      card={({ pinned, close, pin }) => (
        <RecordSheetHoldContext.Provider value={sheetHold.hold}>
          <OpenRecordCard
            record={record}
            label={text}
            pinned={pinned}
            pin={pin}
            onClose={close}
            onAsk={draftId ? (ref, words) => { close(); appendComposerDraft(draftId, `${recordMarkdown(words, ref)} `); setTimeout(() => focusComposer(), 0); } : undefined}
            onConnect={store ? () => { close(); store.dispatch({ type: "togglePlugins", open: true, surface: "apps" }); } : undefined}
            onSignIn={() => { void signInAgainPath().then((path) => { if (path) window.location.assign(path); }); }}
            onBotAsk={askBot}
            // the desktop app: « Open in a window » puts the record shown in a window of its own (M-20261210-006)
            ownWindow={openInDesktopWindow ? {
              open: (target, size) => {
                void requestRecordWindowOpen({ personId, record: target.ref, label: target.label, draftId, messageId, title: recordWindowTitle(target.card, { kind: target.kindName, label: target.label }), ...size })
                  // the record inside goes once its window shows it: never an empty screen between the two
                  .then((result) => result === "created" ? whenRecordWindowShown(recordWindowId(personId)).then(() => true) : result === "focused")
                  .then((moved) => { if (moved) close(); });
              },
            } : undefined}
          />
        </RecordSheetHoldContext.Provider>
      )}
    >
      {(anchor) => (
        <button
          {...anchor}
          type="button"
          dir="ltr"
          lang={lang}
          aria-label={plain ? undefined : chipName}
          title={plain ? undefined : schedule?.fullName ?? text}
          aria-disabled={plain ? true : undefined}
          {...(plain ? { "data-record-plain": record.kind } : { "data-record-link": record.kind })}
          className={plain ? "inline cursor-text break-words text-start" : cn(REF_PILL_CLASS, "max-w-full cursor-pointer")}
          onClick={(event) => {
            // Cmd or Ctrl + click opens the record in its product, as a link would
            if (event.metaKey || event.ctrlKey) {
              event.preventDefault();
              if (!plain) void openRecordInProduct(record);
              return;
            }
            // the desktop app: outside the app, in the one record window, brought forward (D-20261210-023)
            if (!plain && !insideOnce.current && openInDesktopWindow) {
              event.preventDefault();
              const chip = event.currentTarget;
              void openOutside().then((result) => {
                if (result !== "refused") return;
                insideOnce.current = true;
                chip.click();
              });
              return;
            }
            insideOnce.current = false;
            anchor.onClick(event);
          }}
        >
          {plain ? null : product || kind ? <RecordProductMark product={productInfo} className="size-[13px] shrink-0 self-center rounded-[3px]" /> : <FileText size={13} aria-hidden="true" className="shrink-0 self-center text-ink-tertiary" />}
          {schedule?.company ? (
            <span className="inline-flex min-w-0 gap-1">
              <span aria-hidden="true" className="inline-flex max-w-40 min-w-[4ch] gap-1 text-ink-secondary">
                <span className="truncate">{schedule.company}</span>
                <span>·</span>
              </span>
              <span data-morph-title="" className="max-w-[calc(100%-5ch)] shrink-0 truncate">{text}</span>
            </span>
          ) : <span data-morph-title="" className={plain ? undefined : "min-w-0 truncate"}>{text}</span>}
        </button>
      )}
    </HoverCard>
  );
}

/** The most cards one chip's card keeps to go back through. */
export const RECORD_TRAIL_MAX = 8;

/** The record a window shows now (a step to another record included), for its own desktop window. */
export interface RecordWindowTarget {
  ref: RecordRef;
  label: string;
  card: Card | null;
  kindName: string;
}

/** Where the record window can go (M-20261210-006): `open` puts the record shown
 * in a desktop window of its own; in that window, `detached` fills it, `back`
 * puts it back in the app and `onShown` hears which record it shows. */
export interface RecordWindowOwnWindow {
  detached?: boolean;
  open?: (target: RecordWindowTarget, size: { width: number; height: number }) => void;
  back?: (target: RecordWindowTarget) => void;
  onShown?: (target: RecordWindowTarget) => void;
}

/** The card, reading while it is on screen; a ticket, a board and an invoice
 * become their own window (record-window/). A record the card names (a
 * company, an invoice's agreement, a ticket, a parent agreement: any kind) opens
 * in this card's place (a card from a card: never two stacked), with a back
 * arrow in the head that returns to the one it replaced. A record of a product
 * the person does not hold stays plain words. */
export function OpenRecordCard({ record, label, pinned, pin, onClose, onAsk, onConnect, onSignIn, onBotAsk, ownWindow, arrive }: {
  record: RecordRef;
  label: string;
  pinned: boolean;
  pin: () => void;
  onClose: () => void;
  onAsk?: (ref: RecordRef, label: string) => void;
  onConnect?: () => void;
  onSignIn?: () => void;
  /** a request handed to a bot in the chat (Schedule me, Dispatch the ticket, D-20261127-007; an invoice's Send a reminder) */
  onBotAsk?: (text: string) => void;
  ownWindow?: RecordWindowOwnWindow;
  /** a record asked for from outside the card (the app's next record in its one window,
   * D-20261210-023): it opens in this card's place as a record the card names does, the
   * one shown before under the back arrow; each new `at` is a new request */
  arrive?: { ref: RecordRef; label: string; at: number };
}) {
  const [trail, setTrail] = useState<Array<{ ref: RecordRef; label: string }>>([]);
  // the records left by Back, for a way forward (a folder's ›); opening another record forgets them
  const [ahead, setAhead] = useState<Array<{ ref: RecordRef; label: string }>>([]);
  /** another record in this card's place: a record already on the way (the root card included)
   * is gone back to, never pushed again */
  const stepTo = (ref: RecordRef, words: string) => {
    setAhead([]);
    setTrail((steps) => {
      const way = [{ ref: record, label }, ...steps];
      const at = way.findIndex((step) => step.ref.product === ref.product && step.ref.kind === ref.kind && step.ref.id === ref.id);
      if (at >= 0) return steps.slice(0, at);
      return [...steps, { ref, label: words }].slice(-RECORD_TRAIL_MAX);
    });
  };
  // the next record asked for from outside, taken as the card draws: never a frame of the one before
  const [arrived, setArrived] = useState(arrive?.at);
  if (arrive && arrive.at !== arrived) {
    setArrived(arrive.at);
    stepTo(arrive.ref, arrive.label);
  }
  const goBack = trail.length ? () => { setAhead((steps) => [trail.at(-1)!, ...steps]); setTrail((steps) => steps.slice(0, -1)); } : undefined;
  const goForward = ahead.length ? () => { setTrail((steps) => [...steps, ahead[0]!].slice(-RECORD_TRAIL_MAX)); setAhead((steps) => steps.slice(1)); } : undefined;
  // a card opened by a click stays the opened card while it fades out (never the tooltip's layout for its 120 ms)
  const [opened, setOpened] = useState(pinned);
  if (pinned && !opened) setOpened(true);
  const current = trail.at(-1) ?? { ref: record, label };
  const products = useSharedPersonProducts();
  const { product, kind } = findRecordKind(products, current.ref);
  const read = useRecordCard(current.ref, { enabled: true });
  // a ticket, board or invoice card becomes its window once the card is read; a company
  // and a contact become theirs at once (M-20261127-140). A server without the detail
  // route leaves the original card; an invoice keeps the card's facts in its own layout.
  const { refresh: refreshCard } = read;
  const refKind = current.ref.kind;
  const account = refKind === "company" || refKind === "contact" ? refKind : null;
  const kindWindow = refKind === "ticket" || refKind === "board" || refKind === "invoice" || account !== null;
  // the window's reads start with the window, not once its card came back: the counts and the
  // first tab are on their way while the head fills in (M-20261129-031). The card's own change
  // stamp is the light check that says whether what the session kept of the record still answers
  // (M-20261129-035): what was read shows at once, and is read again behind it when the stamp moved
  // or, the stamp unchanged, once it is older than the card's time to live.
  const detail = useRecordDetail(current.ref, kindWindow, refreshCard, read.card?.dates?.updated);
  const { refresh: refreshDetail } = detail;
  // what a window of this kind reads when it opens goes out with the click, while its card is still
  // on its way: the body shows once the card is there, its reads do not wait for it (M-20261129-031)
  const wantOpen = detail.detail?.want;
  useEffect(() => {
    const open = WINDOW_OPEN_SECTIONS[refKind];
    if (kindWindow && open) wantOpen?.(open);
  }, [kindWindow, refKind, wantOpen]);
  // each record of the way keeps the tab the person chose, back and forth
  const [tabs, setTabs] = useState<Record<string, AccountTab>>({});
  const key = recordKey(current.ref);
  // a record of another plugin with a window of its own (a threat, a page, a conversation, M-20261127-141)
  const plugin = usePluginWindow({
    record: current.ref, label: current.label, card: read.card, now: Date.now(), ask: onBotAsk,
    compose: onAsk ? () => onAsk(current.ref, current.label) : undefined,
    back: goBack,
    forward: goForward,
    onChanged: refreshCard,
  });
  const refreshPlugin = useRef(plugin.refresh);
  refreshPlugin.current = plugin.refresh;
  const isProject = isProjectRecord(current.ref);
  const project = useProjectDetail(current.ref, isProject && pinned && Boolean(read.card), read.card?.dates?.updated);
  const refresh = useCallback(() => { refreshCard(); refreshDetail(); refreshPlugin.current?.(); project.refresh(); }, [refreshCard, refreshDetail, project.refresh]);
  const link = recordMarkdown(current.label, current.ref);
  // what the person set in a window (its tab, a board's filters), kept while this card is open:
  // coming back to a record on the way finds it as it was left
  const [views, setViews] = useState<Record<string, unknown>>({});
  const viewKey = recordKey(current.ref);
  const setView = useCallback((view: unknown) => setViews((all) => ({ ...all, [viewKey]: view })), [viewKey]);
  const type = recordWindowType(current.ref);
  const now = Date.now();
  const layout = (() => {
    if (!read.card) return undefined;
    if (isProject && project.available) return { body: <ProjectWindow card={read.card} detail={project} now={now} /> };
    if (current.ref.kind === "ticket") {
      return detail.detail ? {
        body: <TicketWindow card={read.card} detail={detail.detail} type={type} now={now}
          onScheduleMe={onBotAsk ? () => onBotAsk(t("recordWindow.schedule.mePrompt", { record: link })) : undefined}
          onDispatch={onBotAsk ? () => onBotAsk(t("recordWindow.schedule.dispatchPrompt", { record: link })) : undefined} />,
      } : undefined;
    }
    if (current.ref.kind === "board") return detail.detail ? boardWindow({ card: read.card, detail: detail.detail, type, now, view: views[viewKey] as BoardView | undefined, onView: setView }) : undefined;
    if (current.ref.kind === "invoice") {
      return invoiceWindow({ card: read.card, record: current.ref, detail: detail.detail, type, now, view: views[viewKey] as InvoiceView | undefined, onView: setView,
        onRemind: onBotAsk ? () => onBotAsk(t("recordWindow.invoice.remindPrompt", { record: link })) : undefined });
    }
    return undefined;
  })();
  // the record shown, for its own desktop window (M-20261210-006)
  const target: RecordWindowTarget = { ref: current.ref, label: current.label, card: read.card ?? null, kindName: recordKindName(kind) ?? t("recordCard.kindFallback") };
  const shown = useRef(ownWindow?.onShown);
  shown.current = ownWindow?.onShown;
  const targetNow = useRef(target);
  targetNow.current = target;
  useEffect(() => { if (read.card) shown.current?.(targetNow.current); }, [read.card, key, arrive?.at]);
  const scope: RecordOwnWindowScope = ownWindow ? {
    detached: ownWindow.detached,
    ...(ownWindow.open ? { open: (size: { width: number; height: number }) => ownWindow.open!(target, size) } : {}),
    ...(ownWindow.back ? { back: () => ownWindow.back!(target) } : {}),
  } : {};
  // the way here, from the chip's record to this one (M-20261119-084): a number reads with its kind
  const way = [{ ref: record, label }, ...trail];
  const crumbs = trail.length ? way.map((step, index) => {
    const words = /^#?\d+$/.test(step.label.trim()) ? `${recordKindName(findRecordKind(products, step.ref).kind) ?? t("recordCard.kindFallback")} ${step.label}` : step.label;
    return { label: words, ...(index < way.length - 1 ? { onOpen: () => { setAhead([]); setTrail((steps) => steps.slice(0, index)); } } : {}) };
  }) : undefined;
  return (
    <RecordOwnWindowContext.Provider value={scope}>
    <RecordCard
      key={`${current.ref.product}/${current.ref.kind}/${current.ref.id}`}
      record={current.ref}
      label={current.label}
      kindName={recordKindName(kind)}
      product={product ? { name: product.name, ...(product.icon?.url ? { iconUrl: product.icon.url } : {}) } : undefined}
      read={detail.detail || plugin.layout || isProject ? { ...read, refresh } : read}
      window={!read.card ? undefined : account ? accountWindow({
        kind: account, card: read.card, detail: detail.detail, type, now,
        tab: tabs[key], onTab: (tab) => setTabs((now) => ({ ...now, [key]: tab })), idPrefix: `record-${account}-${current.ref.id.replace(/[^A-Za-z0-9_-]/g, "_")}`,
      }) : layout ?? plugin.layout}
      edits={detail.edits}
      titleEdit={detail.title}
      trail={crumbs}
      canOpenRecord={(ref) => Boolean(findRecordKind(products, ref).kind)}
      pinned={opened}
      onClose={onClose}
      onAsk={onAsk ? () => onAsk(current.ref, current.label) : undefined}
      onConnect={onConnect}
      onSignIn={onSignIn}
      onOpenRecord={(ref, words) => {
        pin();
        stepTo(ref, words);
      }}
      onBack={goBack}
    />
    </RecordOwnWindowContext.Provider>
  );
}
