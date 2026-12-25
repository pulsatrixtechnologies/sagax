import { PAGE_ACTION_REQUEST_ID, type PageActionResult } from "../../shared/page-actions";
import { sendPageAction } from "./action-queue";
import { bytesToBase64, capFailure, createCapCalls } from "./capabilities-calls";
export { bytesToBase64, capFailure };
// The wrapper's broker for a page's capabilities (#3413, lot 1b,
// shared/page-capabilities.ts). The page's script (a sandboxed frame: no
// network, no cookie, opaque origin) posts `sagax-cap` messages to its
// wrapper; this answers them with `sagax-cap-result`, calling the server's
// own routes with the READER's session (GET /api/pages/:id/capabilities,
// /data/:source, /viewer, server/routes/page-data.ts). The page never gets a
// session, a token or an address: only the answers, as messages.
//
// The same broker runs in both wrappers: the reading link's bar (main.tsx)
// and the app's open page (src/components/PageViewer.tsx), each with its own
// `api` (the reader's cookie, the app's session) and its own way to open a
// chat; the rules below are the same in both.
//
// Rules, each pinned by capabilities.test.ts:
//  - a message counts only when it comes from that very frame window AND
//    its origin is the sandbox's opaque one ("null"); anything else is
//    ignored, not even answered;
//  - no pageId (a reader not signed in, or with no right on the page): no
//    personal capability, every call is answered `sign_in` (or `not_found`
//    when signed in) with no request at all;
//  - the server's declaration decides (a name it did not grant is refused
//    here without a request, and by the server anyway);
//  - the organization's Ask first (409 ask_first) shows its card in the
//    wrapper's bar; the reader's click is sent to the server, which records it,
//    and the data is read again (no request flag is ever trusted);
//  - once the frame received data, a link opens without a question only when
//    its address appeared as is in a data answer (pageLinkOpensDirectly);
//    any other shows its destination and waits for a click, and so does any
//    address the page asks to open without a click in it;
//  - no timer: a `data` event of the live stream, and the window coming back
//    to focus, make the page read again.
import {
  CAP_EVENT_MESSAGE,
  CAP_HELLO_MESSAGE,
  CAP_READY_MESSAGE,
  CAP_RESULT_MESSAGE,
  CAP_TAKEN_MESSAGE,
  pageCapCallId,
  pageCapGranted,
  normalizePageLinkOrigin,
  pageLinkOpensDirectly,
  parsePageCapabilities,
  PAGE_STORE_NAME,
  pageDataParams,
  parsePageCapRequest,
  parsePageOpenRef,
  parsePageModelQuestion,
  type PageCapabilities,
  type PageCapDenyReason,
  type PageCapError,
  type PageCapRequest,
  type PageDataSchedule,
} from "../../shared/page-capabilities";
import { personPressed } from "../../shared/person-press";
import { parsePageOpenMessage, parsePageOpenUrl } from "../../shared/published-pages";
import { readerApi } from "./api";

/** The origin a sandboxed frame without allow-same-origin has. */
export const PAGE_FRAME_ORIGIN = "null";
/** Window event the live stream raises for a `data` event (live.ts). */
export const DATA_LIVE_EVENT = "sagax-live-data";
/** Window event the live stream raises for a `store` event (lot 3). */
export const STORE_LIVE_EVENT = "sagax-live-store";
/** Window event the live stream raises for a `connector` event (#6378). */
export const CONNECTOR_LIVE_EVENT = "sagax-live-connector";

const SOURCE_NAME = /^[\w-]{1,80}$/;
const SET_MAX = 2_000;
const EVENT_GAP_MS = 1_000;

/** A message counts only when it comes from the page's own frame window and
 * from its opaque origin. Pure. */
export function fromPageFrame(event: { source: unknown; origin: string }, frame: Window | null | undefined, origin: string = PAGE_FRAME_ORIGIN): boolean {
  return Boolean(frame) && event.source === frame && event.origin === origin;
}

/** What a page's bridge says it subscribed to, in its hello (D-20261210-026):
 * data sources and connectors, checked; null when the hello names none. Pure. */
export function pageWatches(data: unknown): { data: Set<string>; connectors: Set<string> } | null {
  const record = data && typeof data === "object" ? data as { watch?: unknown; watchConnectors?: unknown } : {};
  if (!Array.isArray(record.watch) && !Array.isArray(record.watchConnectors)) return null;
  const names = (list: unknown, ok: (name: unknown) => string | null) => new Set((Array.isArray(list) ? list : []).slice(0, 200).map(ok).filter((name): name is string => name !== null));
  return { data: names(record.watch, (name) => parseDataEvent({ name })), connectors: names(record.watchConnectors, (name) => parseConnectorEvent({ name })) };
}

/** A live `data` event's source name, checked, or null. Pure. */
export function parseDataEvent(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const name = (data as { name?: unknown }).name;
  return typeof name === "string" && SOURCE_NAME.test(name) ? name : null;
}

/** The connector a live `connector` event names (#6378): a declared
 * connector's name as written (no control character). Pure. */
export function parseConnectorEvent(data: unknown): string | null {
  const name = data && typeof data === "object" ? (data as { name?: unknown }).name : undefined;
  return typeof name === "string" && name.length > 0 && name.length <= 200 && ![...name].some((char) => char.charCodeAt(0) < 32) ? name : null;
}

/** A card ignores the clicks that follow its appearance by this long: the
 * page chooses when a card appears and could put a decoy under the cursor. */
export const CARD_GUARD_MS = 600;
/** An address longer than this shows its middle cut, with a way to see it all. */
export const LINK_SHOWN_CHARS = 120;

/** A card the reader answers: `by` names who asks (the organization's rule,
 * the reader's own rule, or the page for a change below Full access);
 * `always` is false when the organization turned Always allow off (the
 * button is then hidden). */
export interface PendingApproval { id: number; name: string; label: string; at: number; by: "org" | "person" | "page"; always: boolean }
/** A link the page asked to open: `host` apart, `rest` (path, query and
 * fragment, as is) under it; `always` when "Always allow this site" can be
 * offered (an http(s) site, not an e-mail address). */
export interface PendingLink { id: number; url: string; host: string; rest: string; always: boolean; at: number; origin?: string }
export type LinkChoice = "open" | "always" | "cancel";

/** The address in two parts for the card: the host, then everything after
 * it, as written (query and fragment included), and that rest cut in the
 * middle when it is longer than `max`. Pure. */
export function splitAddress(url: string, max: number = LINK_SHOWN_CHARS): { host: string; rest: string; short: string; cut: boolean } {
  let host = "";
  let rest = "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "mailto:") {
      host = parsed.pathname;
      rest = `${parsed.search}${parsed.hash}`;
    } else {
      host = parsed.host;
      rest = `${parsed.pathname === "/" && !parsed.search && !parsed.hash ? "" : parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    host = url.slice(0, 80);
  }
  if (rest.length <= max) return { host, rest, short: rest, cut: false };
  const keep = Math.max(2, max - 1);
  const head = Math.ceil(keep * 0.6);
  return { host, rest, short: `${rest.slice(0, head)}…${rest.slice(rest.length - (keep - head))}`, cut: true };
}

export interface CapabilityState {
  /** The declaration has been asked (an answer or a refusal). */
  loaded: boolean;
  /** What the server says this version was granted. */
  caps: PageCapabilities | null;
  /** The data the page may read, with their human labels. */
  reads: { name: string; label: string }[];
  approvals: PendingApproval[];
  links: PendingLink[];
  /** #6378: the page's data schedule, when this reader is its person. */
  refresh: PageDataSchedule | null;
}

export interface BrokerDeps {
  /** The page's frame window, when it is there. */
  frame(): Window | null;
  /** The server, with this reader's own session. Throws with `status`/`code`. */
  api<T>(path: string, init?: { method: "POST" | "PUT" | "DELETE"; body?: unknown }): Promise<T>;
  /** The window the capability messages come from: the page's frame (the
   * default origin is the sandbox's opaque "null"), or in the app's preview
   * the preview wrapper that relays them (PREVIEW_CAP_RELAY_SOURCE), whose
   * origin is then `origin`. */
  frameOrigin?: string | (() => string);
  /** The page's own frame, which posts the open-link messages to the app
   * directly (default: `frame`). */
  openFrame?(): Window | null;
  /** The version the app's preview shows (sent as ?version=n); the reading
   * link serves the published one. */
  version?: number;
  /** Present only for a signed-in reader who may read the page. */
  pageId?: string;
  signedIn: boolean;
  lang: "fr" | "en";
  /** Open an http(s) or mailto address in the system browser. */
  openUrl(url: string): void;
  /** Open a bot's chat or one of its conversations; false: not possible here. */
  openRef(ref: { botId: string; threadId?: string }): boolean;
  now?(): number;
  /** Replaces the default files.download save (one anchor, cleaned name). */
  saveFile?(file: { name: string; mime: string; bytes: Uint8Array }): void;
  /** Replaces the default files.add picker (one file input in the wrapper);
   * null when the reader picked nothing. */
  pickFile?(accept: readonly string[]): Promise<{ name: string; mime: string; bytes: Uint8Array } | null>;
}

export type ApprovalChoice = "once" | "always" | "decline";

export interface CapabilityBroker {
  start(): Promise<void>;
  /** A message from any window: answers it when it is the page's call. */
  onMessage(event: { source: unknown; origin: string; data: unknown; userActivation?: { isActive?: boolean } | null }): Promise<boolean>;
  /** A link the page asked to open through the wrapper's own bridge: true
   * when this took it (the reader is asked first), so the caller stops it. */
  guardOpen(event: { source: unknown; data: unknown }): boolean;
  /** The live stream says a data source changed. True when the page
   * watches it (it reads it again in place); false: only a redraw shows it. */
  dataChanged(name: string): boolean;
  /** The live stream says a store collection changed (lot 3). */
  storeChanged(name: string): void;
  /** The live stream says the page's schedule read this connector again
   * (#6378). True when the page watches it, as for dataChanged. */
  connectorChanged(name: string): boolean;
  /** The window came back to focus. */
  refocused(): void;
  /** Answers a card; Allow and Always allow are ignored for CARD_GUARD_MS after it appeared (returns false). */
  resolveApproval(id: number, choice: ApprovalChoice): boolean;
  /** Same for a link card: Open and Always allow this site wait, Cancel never does. */
  resolveLink(id: number, choice: LinkChoice): boolean;
  /** #6378: the page's person asks for a read now, outside the interval. */
  refreshNow(): Promise<void>;
  getState(): CapabilityState;
  subscribe(listener: () => void): () => void;
}

const EMPTY: CapabilityState = { loaded: false, caps: null, reads: [], approvals: [], links: [], refresh: null };

function boundedAdd(set: Set<string>, values: readonly string[]) {
  for (const value of values) {
    if (set.size >= SET_MAX) return;
    if (typeof value === "string") set.add(value);
  }
}

export function createCapabilityBroker(deps: BrokerDeps): CapabilityBroker {
  const now = () => deps.now?.() ?? Date.now();
  let state: CapabilityState = EMPTY;
  const listeners = new Set<() => void>();
  const set = (next: Partial<CapabilityState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  // what the frame received: the mark that closes the open-link exit
  let receivedData = false;
  const links = new Set<string>();
  const refs = new Set<string>();
  const readNames = new Set<string>();
  // what the page subscribed to, as its bridge says in its hello (D-20261210-026)
  let watched: { data: Set<string>; connectors: Set<string> } = { data: new Set(), connectors: new Set() };
  const lastEvent = new Map<string, number>();
  let started: Promise<void> | null = null;
  let seq = 0;
  const approvals = new Map<number, (choice: ApprovalChoice) => void>();
  const asking = new Map<string, Promise<ApprovalChoice>>();
  const pendingLinks = new Map<number, string>();
  const actionRequests = new Map<string, Promise<PageActionResult>>();

  const post = (message: Record<string, unknown>) => {
    // an opaque origin cannot be named: the target is that one window
    deps.frame()?.postMessage({ v: 1, ...message }, "*");
  };
  const answer = (id: number, outcome: { ok: true; value: unknown } | { ok: false; error: PageCapError; message?: string; reason?: PageCapDenyReason }) => post({ type: CAP_RESULT_MESSAGE, id, ...outcome });

  // the route's query: the version the preview shows, the reader's language
  const route = (path: string, extra: Record<string, string> = {}) => {
    const query = new URLSearchParams({ ...extra, ...(deps.version !== undefined ? { version: String(deps.version) } : {}), lang: deps.lang });
    return `/api/pages/${encodeURIComponent(deps.pageId!)}/${path}?${query}`;
  };

  const load = async () => {
    if (!deps.pageId) return set({ loaded: true });
    try {
      const body = await deps.api<{ capabilities?: unknown; reads?: unknown; refresh?: PageDataSchedule }>(route("capabilities"));
      const caps = parsePageCapabilities(body.capabilities);
      const reads = Array.isArray(body.reads)
        ? body.reads.filter((entry): entry is { name: string; label: string } => Boolean(entry) && typeof (entry as { name?: unknown }).name === "string" && typeof (entry as { label?: unknown }).label === "string")
          .slice(0, 20).map((entry) => ({ name: entry.name, label: entry.label.slice(0, 120) }))
        : [];
      // #6378: the page's person gets their schedule in the same answer
      set({ loaded: true, caps, reads, refresh: body.refresh ?? null });
    } catch {
      set({ loaded: true, caps: null, reads: [] });
    }
  };

  // #6378: the person's click reads the declared data and connector reads
  // again on the server (the same run as the schedule's), then this page
  // reads them again: its data sources and its connector subscriptions
  const refreshNow = async () => {
    if (!deps.pageId) return;
    const body = await deps.api<{ refresh?: PageDataSchedule }>(route("data-refresh"), { method: "POST" });
    if (!body.refresh) return;
    set({ refresh: body.refresh });
    for (const name of state.reads.map((entry) => entry.name)) post({ type: CAP_EVENT_MESSAGE, cap: "data", name });
    for (const name of new Set([...Object.keys(state.caps?.connectors ?? {}), ...(state.caps?.actions?.length ? ["perspicax"] : [])])) post({ type: CAP_EVENT_MESSAGE, cap: "connector", name });
  };

  const askFirst = (name: string, shown?: string, how: Pick<PendingApproval, "by" | "always"> = { by: "org", always: true }): Promise<ApprovalChoice> => {
    const open = asking.get(name);
    if (open) return open;
    const id = ++seq;
    const label = shown ?? state.reads.find((entry) => entry.name === name)?.label ?? name;
    const pending = new Promise<ApprovalChoice>((resolve) => {
      approvals.set(id, (choice) => {
        approvals.delete(id);
        asking.delete(name);
        set({ approvals: state.approvals.filter((entry) => entry.id !== id) });
        resolve(choice);
      });
    });
    asking.set(name, pending);
    set({ approvals: [...state.approvals, { id, name, label, at: now(), ...how }] });
    return pending;
  };

  /** One call the organization may ask first about: the card, outside the
   * page; the reader's own answer goes to the server, which records it, and
   * only then is the call made again (no flag in the request is ever
   * trusted). `key` names the card (one per key at a time). */
  const withAskFirst = async <T,>(key: string, label: string | undefined, run: () => Promise<T>, asked = false): Promise<T> => {
    try {
      return await run();
    } catch (cause) {
      const failure = capFailure(cause);
      const said = (cause as { body?: { approvalId?: unknown; label?: unknown; by?: unknown; always?: unknown } }).body;
      const approvalId = said?.approvalId;
      if (failure.error !== "ask_first" || asked || typeof approvalId !== "string") throw cause;
      // the server names what a call wants to do (lot 7: the connector, its tool, the reader's account)
      // who asks, and whether Always allow may be kept, as the server said
      const by = said?.by === "person" || said?.by === "page" ? said.by : "org";
      const choice = await askFirst(key, label ?? (typeof said?.label === "string" ? said.label.slice(0, key.startsWith("action:") ? 2_000 : 160) : undefined), { by, always: said?.always !== false });
      await deps.api(`/api/pages/${encodeURIComponent(deps.pageId!)}/data-approvals/${encodeURIComponent(approvalId)}?lang=${deps.lang}`, { method: "POST", body: { answer: choice === "decline" ? "deny" : choice } });
      const read = !key.includes(":") && key !== "model";
      if (choice === "decline") throw Object.assign(new Error(deps.lang === "fr" ? (read ? "Tu as refusé cette lecture." : "Tu as refusé cette demande.") : (read ? "You declined this read." : "You declined this request.")), { code: "denied", reason: "declined", status: 403 });
      return withAskFirst(key, label, run, true);
    }
  };

  const readData = (name: string, fresh: boolean, params: Record<string, string> = {}): Promise<unknown> => withAskFirst(name, undefined, async () => {
    const body = await deps.api<{ value?: unknown; links?: unknown; refs?: unknown }>(route(`data/${encodeURIComponent(name)}`, { ...(fresh ? { fresh: "1" } : {}), ...params }));
    receivedData = true;
    readNames.add(name);
    // the exits the source named, as the server sent them: nothing is computed here
    if (Array.isArray(body.links)) boundedAdd(links, body.links as string[]);
    if (Array.isArray(body.refs)) boundedAdd(refs, body.refs as string[]);
    return body.value ?? null;
  });

  const open = async (args: Record<string, unknown> | undefined, fromPerson: boolean): Promise<{ ok: true; value: unknown } | { ok: false; error: PageCapError; message?: string }> => {
    const ref = typeof args?.ref === "string" ? args.ref : "";
    const target = parsePageOpenRef(ref);
    if (target) {
      // only a reference a data answer held, never one the page made up
      if (!refs.has(ref)) return { ok: false, error: "not_found", message: "Unknown reference." };
      return deps.openRef(target) ? { ok: true, value: true } : { ok: false, error: "unavailable", message: "This cannot be opened here." };
    }
    const url = parsePageOpenUrl(ref);
    if (!url) return { ok: false, error: "bad_request", message: "Not an address this page may open." };
    // a page that asks by itself gets the question, whatever the address
    if (fromPerson && pageLinkOpensDirectly(url, { receivedData, links })) {
      deps.openUrl(url);
      return { ok: true, value: true };
    }
    return { ok: true, value: await askLink(url) };
  };

  const { storeCall, filesCall, downloadFile } = createCapCalls(deps, route);

  const linkRoute = (extra = "") => `/api/pages/${encodeURIComponent(deps.pageId!)}/link-approvals${extra}`;
  /** A link no data answer named: opens at once when the reader allowed
   * this site for this page (kept on the server, like the data approvals),
   * else shows its card and waits. True when it opened. */
  const askLink = async (url: string): Promise<boolean> => {
    if ([...pendingLinks.values()].includes(url)) return false;
    const { host, rest } = splitAddress(url);
    // the approval is kept per origin (scheme, host and port), never per host
    let origin: string | null = null;
    try {
      origin = normalizePageLinkOrigin(new URL(url).origin);
    } catch { /* not an address with an origin */ }
    // "Always allow this site" is offered only when the server answered the
    // question (`allowed: false`): where the route is missing or fails the
    // option would do nothing, so it is not shown
    let always = false;
    if (origin && deps.pageId) {
      try {
        const known = await deps.api<{ allowed?: unknown }>(linkRoute(`?${new URLSearchParams({ origin })}`));
        if (known.allowed === true) {
          deps.openUrl(url);
          return true;
        }
        always = known.allowed === false;
      } catch { /* the route is not there or failed: the card asks, without that option */ }
    }
    const id = ++seq;
    pendingLinks.set(id, url);
    set({ links: [...state.links, { id, url, host, rest, always, at: now(), ...(origin ? { origin } : {}) }] });
    return false;
  };

  return {
    start() {
      // the frame's calls wait for this: it listens now; taken: it says
      // taken for each call it knows, so the frame may bound its wait (#3657)
      post({ type: CAP_READY_MESSAGE, taken: true });
      started ??= load();
      return started;
    },
    async onMessage(event) {
      if (!fromPageFrame(event, deps.frame(), typeof deps.frameOrigin === "function" ? deps.frameOrigin() : deps.frameOrigin)) return false;
      // the bridge started (or restarted): tell it the broker listens
      if (event.data && typeof event.data === "object" && (event.data as { type?: unknown; v?: unknown }).type === CAP_HELLO_MESSAGE && (event.data as { v?: unknown }).v === 1) {
        watched = pageWatches(event.data) ?? watched;
        post({ type: CAP_READY_MESSAGE, taken: true });
        return true;
      }
      const request: PageCapRequest | null = parsePageCapRequest(event.data);
      if (!request) {
        // #3657: a call this app does not know (a later capability) is
        // answered, never dropped, so the page does not wait in silence
        const unknown = pageCapCallId(event.data);
        if (unknown === null) return false;
        answer(unknown, { ok: false, error: "unavailable", message: deps.lang === "fr" ? "Cette app ne peut pas encore faire ça. Mets l'app à jour pour t'en servir." : "This app cannot do this yet. Update the app to use it." });
        return true;
      }
      const id = request.id;
      // known: the page's bounded wait stops; the answer may wait on the reader
      post({ type: CAP_TAKEN_MESSAGE, id });
      // no pageId: not signed in (or no right): no personal capability, and
      // no request leaves for the server
      if (!deps.pageId) {
        answer(id, { ok: false, error: deps.signedIn ? "not_found" : "sign_in", message: deps.signedIn ? "This page is not available." : "Sign in to use this page's data." });
        return true;
      }
      // Transient activation ends across the wait below. Read it now.
      // A page can set gesture true on a load, so that flag is not the click.
      const fromClick = event.userActivation?.isActive === true;
      await (started ??= load());
      const storeCap = request.cap.startsWith("store.");
      const actionCap = request.cap.startsWith("actions.");
      const source = request.cap === "data.read" || actionCap ? request.args?.name : storeCap ? request.args?.collection : request.cap === "connector.call" ? request.args?.connector : undefined;
      const tool = request.cap === "connector.call" ? request.args?.tool : undefined;
      if (request.cap === "connector.call" && (typeof source !== "string" || typeof tool !== "string")) {
        answer(id, { ok: false, error: "bad_request", message: "A connector and a tool are needed." });
        return true;
      }
      if (request.cap === "data.read" && (typeof source !== "string" || !SOURCE_NAME.test(source))) {
        answer(id, { ok: false, error: "bad_request", message: "A data source name is needed." });
        return true;
      }
      if (storeCap && (typeof source !== "string" || !PAGE_STORE_NAME.test(source))) {
        answer(id, { ok: false, error: "bad_request", message: "A collection name is needed." });
        return true;
      }
      // the server's declaration decides; a name it did not grant is
      // refused without a request (the server refuses it again anyway)
      if (state.caps && !pageCapGranted(state.caps, request.cap, typeof source === "string" ? source : undefined, typeof tool === "string" ? tool : undefined)) {
        answer(id, { ok: false, error: "not_declared", message: `This page does not declare ${request.cap === "data.read" ? `the data source ${String(source)}` : storeCap ? `the collection ${String(source)}` : request.cap}.` });
        return true;
      }
      try {
        if (request.cap === "data.read") {
          const params = request.args?.params;
          const fresh = Boolean(params && typeof params === "object" && (params as { fresh?: unknown }).fresh === true);
          // the page's filter (#3449): string values only, the route's own keys left out
          const record = params && typeof params === "object" && !Array.isArray(params) ? params as Record<string, unknown> : {};
          const passed = pageDataParams(Object.entries(record).filter(([, value]) => typeof value === "string"));
          if (!passed) {
            answer(id, { ok: false, error: "bad_request", message: "These data parameters are not valid." });
            return true;
          }
          answer(id, { ok: true, value: await readData(source as string, fresh, passed) });
        } else if (request.cap === "viewer.get") {
          const info = await deps.api<unknown>(route("viewer"));
          // the reader's name is personal data too: a link opens only with a question from now on
          receivedData = true;
          answer(id, { ok: true, value: info });
        } else if (storeCap) {
          answer(id, await storeCall(request, source as string));
        } else if (request.cap === "model.ask") {
          // lot 4: one question on the reader's own account
          const question = parsePageModelQuestion(request.args);
          if (question === null) answer(id, { ok: false, error: "bad_request", message: "A question needs a prompt." });
          else if (question === "too_large") answer(id, { ok: false, error: "too_large", message: "This question is too long for a page." });
          else answer(id, { ok: true, value: await withAskFirst("model", deps.lang === "fr" ? "une question à un modèle" : "a question to a model", () => deps.api(route("model"), { method: "POST", body: question })) });
        } else if (actionCap) {
          const mode = request.cap.slice("actions.".length);
          const input = request.args ?? {};
          const requestId = typeof input.requestId === "string" ? input.requestId : "";
          const send = <T,>(path: string, body: Record<string, unknown>) => deps.api<T>(route(`actions/${path}`), { method: "POST", body });
          const status = () => send<PageActionResult | null>("status", { requestId });
          receivedData = true;
          if (mode === "read") {
            const value = await withAskFirst(`action-read:${String(source)}:${String(input.rowId)}`, undefined, () => send("read", input));
            answer(id, { ok: true, value });
          } else if (!PAGE_ACTION_REQUEST_ID.test(requestId) || (mode === "run" && !fromClick)) {
            answer(id, { ok: false, error: "bad_request", message: deps.lang === "fr" ? "Enregistre depuis le bouton de la ligne." : "Save from the row's button." });
          } else if (mode === "status") {
            answer(id, { ok: true, value: [...actionRequests.keys()].some((key) => key.startsWith(`${requestId}:`)) ? { requestId, state: "pending" } : await status() });
          } else {
            // Compare the payload as well as the key. The server repeats this check.
            const queued = JSON.stringify(input);
            const queueKey = `${requestId}:${queued}`;
            let pending = actionRequests.get(queueKey);
            if (!pending) {
              const frame = event.source;
              const run = () => {
                if (deps.frame() !== frame) return Promise.resolve({ requestId, state: "refused" as const, reason: "page_closed" });
                return withAskFirst(`action:${requestId}`, undefined, () => send<PageActionResult>("run", { ...input, click: true }));
              };
              pending = sendPageAction(run, () => deps.frame() === frame, { requestId, state: "refused", reason: "page_closed" }).finally(() => actionRequests.delete(queueKey));
              actionRequests.set(queueKey, pending);
            }
            try {
              answer(id, { ok: true, value: await pending });
            } catch (cause) {
              const failure = capFailure(cause);
              answer(id, { ok: true, value: { requestId, state: "refused", reason: failure.reason ?? failure.error } });
            }
          }
        } else if (request.cap === "connector.call") {
          // lot 7: the reader's own connector; a change only from their click
          const call = { connector: source as string, tool: tool as string, arguments: request.args?.arguments && typeof request.args.arguments === "object" ? request.args.arguments : {}, click: fromClick };
          const value = await withAskFirst(`connector:${call.connector}/${call.tool}`, undefined, () => deps.api(route("connector"), { method: "POST", body: call }));
          // the reader's own data: a link opens only with a question from now on
          receivedData = true;
          answer(id, { ok: true, value });
        } else if (request.cap === "page.propose") {
          // lot 6: a new proposed version, for the page's person and editors
          const content = request.args?.content;
          const title = request.args?.title;
          if (typeof content !== "string" || !content.trim() || (title !== undefined && title !== null && typeof title !== "string")) answer(id, { ok: false, error: "bad_request", message: "A version needs its content." });
          else answer(id, { ok: true, value: await deps.api(route("proposals"), { method: "POST", body: { content, ...(typeof title === "string" ? { title } : {}) } }) });
        } else if (request.cap === "files.add" || request.cap === "files.list" || request.cap === "files.get" || request.cap === "files.remove") {
          answer(id, await filesCall(request, fromClick));
        } else if (request.cap === "files.download" && state.caps) {
          answer(id, downloadFile(request, fromClick));
        } else if (!state.caps) {
          answer(id, { ok: false, error: "unavailable", message: "This page's capabilities could not be read." });
        } else {
          answer(id, await open(request.args, personPressed(event)));
        }
      } catch (cause) {
        const failure = capFailure(cause);
        answer(id, { ok: false, ...failure });
      }
      return true;
    },
    guardOpen(event) {
      const frame = deps.openFrame ? deps.openFrame() : deps.frame();
      if (!frame || event.source !== frame) return false;
      const url = parsePageOpenMessage(event.data);
      if (!url || pageLinkOpensDirectly(url, { receivedData, links })) return false;
      void askLink(url);
      return true;
    },
    dataChanged(name) {
      if (!state.caps || !pageCapGranted(state.caps, "data.read", name)) return false;
      post({ type: CAP_EVENT_MESSAGE, cap: "data", name });
      return watched.data.has(name);
    },
    storeChanged(name) {
      if (!state.caps || !pageCapGranted(state.caps, "store.list", name)) return;
      post({ type: CAP_EVENT_MESSAGE, cap: "store", name });
    },
    connectorChanged(name) {
      const actionReads = name === "perspicax" && state.caps?.actions?.length;
      if (!actionReads && !Object.hasOwn(state.caps?.connectors ?? {}, name)) return false;
      post({ type: CAP_EVENT_MESSAGE, cap: "connector", name });
      return watched.connectors.has(name);
    },
    refocused() {
      const at = now();
      for (const name of readNames) {
        if (at - (lastEvent.get(name) ?? 0) < EVENT_GAP_MS) continue;
        lastEvent.set(name, at);
        post({ type: CAP_EVENT_MESSAGE, cap: "data", name });
      }
    },
    resolveApproval(id, choice) {
      const entry = state.approvals.find((card) => card.id === id);
      if (!entry || (choice !== "decline" && now() - entry.at < CARD_GUARD_MS)) return false;
      approvals.get(id)?.(choice);
      return true;
    },
    resolveLink(id, choice) {
      const entry = state.links.find((card) => card.id === id);
      if (!entry || (choice !== "cancel" && now() - entry.at < CARD_GUARD_MS)) return false;
      pendingLinks.delete(id);
      set({ links: state.links.filter((card) => card.id !== id) });
      if (choice === "cancel") return true;
      if (choice === "always" && entry.always && entry.origin) {
        // kept on the server for this reader, page and origin; this link opens either way
        void deps.api(linkRoute(), { method: "POST", body: { origin: entry.origin, answer: "always" } }).catch(() => undefined);
      }
      deps.openUrl(entry.url);
      return true;
    },
    refreshNow,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** The reading link's wiring: the broker listens on the wrapper's window,
 * takes over the wrapper's own open-link bridge for a frame that received
 * data (capture phase, before the inline handler), turns the live stream's
 * `data` event and the window's focus into one read again each, and starts
 * by asking the server what this version declares. No timer. */
export function watchPageCapabilities(frame: HTMLIFrameElement | null, input: { pageId?: string; version?: number; signedIn: boolean; lang: "fr" | "en" }): { broker: CapabilityBroker; stop(): void } | null {
  if (!frame) return null;
  const broker = createCapabilityBroker({
    frame: () => frame.contentWindow,
    api: <T,>(path: string, init?: { method: "POST" | "PUT" | "DELETE"; body?: unknown }) => readerApi<T>(path, init),
    ...(input.pageId ? { pageId: input.pageId } : {}),
    ...(input.version !== undefined ? { version: input.version } : {}),
    signedIn: input.signedIn,
    lang: input.lang,
    openUrl: (url) => { window.open(url, "_blank", "noopener,noreferrer"); },
    openRef: (ref) => {
      // the reading link is a browser tab: a conversation opens in the app's
      // own address; a bot alone has no address of its own here
      if (!ref.threadId) return false;
      window.open(`${location.origin}/#thread=${encodeURIComponent(ref.threadId)}&bot=${encodeURIComponent(ref.botId)}`, "_blank", "noopener,noreferrer");
      return true;
    },
  });
  const onMessage = (event: MessageEvent) => { void broker.onMessage(event); };
  const onGuard = (event: MessageEvent) => { if (broker.guardOpen(event)) event.stopImmediatePropagation(); };
  const onData = (event: Event) => {
    const name = parseDataEvent((event as CustomEvent).detail);
    if (name) broker.dataChanged(name);
  };
  const onStore = (event: Event) => {
    const name = parseDataEvent((event as CustomEvent).detail);
    if (name) broker.storeChanged(name);
  };
  const onConnector = (event: Event) => {
    const name = parseConnectorEvent((event as CustomEvent).detail);
    if (name) broker.connectorChanged(name);
  };
  const onFocus = () => broker.refocused();
  const onVisible = () => { if (document.visibilityState === "visible") broker.refocused(); };
  window.addEventListener("message", onMessage);
  window.addEventListener("message", onGuard, true);
  window.addEventListener(DATA_LIVE_EVENT, onData);
  window.addEventListener(STORE_LIVE_EVENT, onStore);
  window.addEventListener(CONNECTOR_LIVE_EVENT, onConnector);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisible);
  void broker.start();
  return {
    broker,
    stop() {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("message", onGuard, true);
      window.removeEventListener(DATA_LIVE_EVENT, onData);
      window.removeEventListener(STORE_LIVE_EVENT, onStore);
      window.removeEventListener(CONNECTOR_LIVE_EVENT, onConnector);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    },
  };
}
