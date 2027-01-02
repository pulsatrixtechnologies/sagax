import { escapeLinkLabel, webLinkHref } from "./markdown-links.ts";

// "#QA PR 245" in prose becomes a link to that thread. Bots are asked to
// write a thread's title as #Title when they mention one, and the person
// may type the same. Resolution mirrors @mention resolution for bots:
// word-start, longest known title first, case-insensitive — titles hold
// spaces, so the longest known title following the "#" wins. Nothing else
// is a link: "#123" issue numbers, "# Heading" markers (the parser never
// hands those here) and unknown titles all stay plain text.

/** A thread the person can see: any bot's task, or a room's. `activeAt`
 * orders threads that share a title (newest wins) after the current bot. */
export interface ThreadRefCandidate {
  botId: string;
  botName: string;
  threadId: string;
  title: string;
  activeAt?: number;
}

export interface ResolvedThreadRef {
  botId: string;
  botName: string;
  threadId: string;
  title: string;
  /** another visible thread shares this title; the tooltip names the bot */
  ambiguous: boolean;
}

/** One run of text, linked when `ref` is set. */
export interface ThreadRefSpan {
  text: string;
  ref?: ResolvedThreadRef;
}

interface TitleGroup {
  lower: string;
  candidates: ThreadRefCandidate[];
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;
/** a "#" glued to one of these is not a word start: C#Title, &#39;, ##x */
const NOT_WORD_START = /[\p{L}\p{N}_#&]/u;

/** Spacing a pasted thread token needs on each side: a lead space after
 * any char the resolver refuses as a word start — word chars, but also #
 * and &, so a paste after them cannot glue into ##Title — and a trail
 * space before a plain word char. */
export function threadTokenSpacing(text: string, start: number, end: number): { lead: string; trail: string } {
  return {
    lead: start > 0 && NOT_WORD_START.test(text[start - 1] ?? "") ? " " : "",
    trail: end < text.length && WORD_CHAR.test(text[end] ?? "") ? " " : "",
  };
}

/** Only a title that is a real name can be linked: "123" would turn every
 * issue number into a thread link. */
function linkable(title: string): boolean {
  return title.length > 0 && !/^\d+$/.test(title);
}

/** Known titles, longest first, each with every thread that carries it in
 * the caller's (recency) order. */
function groupTitles(threads: ThreadRefCandidate[]): TitleGroup[] {
  const groups = new Map<string, TitleGroup>();
  const seen = new Set<string>();
  for (const thread of threads) {
    const title = thread.title.trim();
    const key = `${thread.botId}/${thread.threadId}`;
    if (!linkable(title) || seen.has(key)) continue;
    seen.add(key);
    const lower = title.toLowerCase();
    const group = groups.get(lower);
    if (group) group.candidates.push({ ...thread, title });
    else groups.set(lower, { lower, candidates: [{ ...thread, title }] });
  }
  return [...groups.values()].sort((a, b) => b.lower.length - a.lower.length);
}

/** Which of several same-titled threads a mention means: the current
 * bot's, else the most recently active, else the first — flagged so the
 * link can say which bot it landed on. */
function pick(candidates: ThreadRefCandidate[], currentBotId: string | undefined): ResolvedThreadRef {
  const resolved = (thread: ThreadRefCandidate, ambiguous: boolean): ResolvedThreadRef => ({
    botId: thread.botId, botName: thread.botName, threadId: thread.threadId, title: thread.title, ambiguous,
  });
  if (candidates.length === 1) return resolved(candidates[0], false);
  const own = candidates.filter((thread) => thread.botId === currentBotId);
  if (own.length === 1) return resolved(own[0], false);
  const pool = own.length > 1 ? own : candidates;
  const stamps = pool.map((thread) => thread.activeAt);
  if (stamps.every((stamp) => typeof stamp === "number")) {
    const newest = Math.max(...stamps);
    const latest = pool.filter((thread) => thread.activeAt === newest);
    if (latest.length === 1) return resolved(latest[0], false);
  }
  return resolved(pool[0], true);
}

/** Split `text` into plain runs and linked "#Title" runs. The linked run
 * keeps the person's own spelling ("#qa pr 245" stays as typed). */
export function resolveThreadRefs(text: string, threads: ThreadRefCandidate[], currentBotId?: string): ThreadRefSpan[] {
  const groups = groupTitles(threads);
  if (!groups.length || !text.includes("#")) return [{ text }];
  const spans: ThreadRefSpan[] = [];
  let last = 0;
  let at = text.indexOf("#");
  while (at !== -1) {
    const before = at > 0 ? text[at - 1] : "";
    const start = at + 1;
    let matched: { end: number; ref: ResolvedThreadRef } | null = null;
    if (!before || !NOT_WORD_START.test(before)) {
      for (const group of groups) {
        const end = start + group.lower.length;
        if (text.slice(start, end).toLowerCase() !== group.lower) continue;
        const after = text[end] ?? "";
        if (after && WORD_CHAR.test(after)) continue;
        matched = { end, ref: pick(group.candidates, currentBotId) };
        break;
      }
    }
    if (matched) {
      if (at > last) spans.push({ text: text.slice(last, at) });
      spans.push({ text: text.slice(at, matched.end), ref: matched.ref });
      last = matched.end;
      at = text.indexOf("#", matched.end);
    } else {
      at = text.indexOf("#", at + 1);
    }
  }
  if (last < text.length) spans.push({ text: text.slice(last) });
  return spans.length ? spans : [{ text }];
}

// ── canonical thread links ─────────────────────────────────────────────
// sagax://thread/<id>?bot=<owner> is the one spelling a copied
// reference has, in the clipboard and inside sent messages. The bot id is
// optional when parsing — a bare link or a raw UUID resolves by preference
// — but copy always emits it, so a paste round-trips to the exact thread.

/** Where a canonical link points. `botId` is the owner the link was copied
 * from, when it carries one; `serverId` the server it was copied on. */
export interface ThreadRefAddress {
  threadId: string;
  botId?: string;
  serverId?: string;
}

const THREAD_URL_PREFIX = "sagax://thread/";
const BOT_URL_PREFIX = "sagax://bot/";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_LIMIT = 256;

const plainId = (value: string): string | null => {
  // oxlint-disable-next-line no-control-regex -- a thread id never carries control characters
  if (!value || value.length > ID_LIMIT || /[\u0000-\u001f]/.test(value)) return null;
  return value;
};

/** The canonical link for a thread a person can copy. */
export function threadRefUrl(ref: { botId: string; threadId: string }): string {
  return THREAD_URL_PREFIX + encodeURIComponent(ref.threadId) + "?bot=" + encodeURIComponent(ref.botId);
}

/** Parse a canonical thread link; null for anything else, including
 * near-misses with extra path, extra query or a foreign scheme. */
export function parseThreadRefUrl(value: string): ThreadRefAddress | null {
  const raw = value.trim();
  if (!raw.toLowerCase().startsWith(THREAD_URL_PREFIX)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port || url.hash) return null;
  if (url.hostname.toLowerCase() !== "thread") return null;
  let threadId: string;
  try {
    threadId = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return null;
  }
  if (!threadId || threadId.includes("/") || url.pathname.slice(1) !== encodeURIComponent(threadId)) return null;
  const keys = [...url.searchParams.keys()];
  if (keys.some((key) => key !== "bot" && key !== "server")) return null;
  const bot = url.searchParams.get("bot");
  if (keys.length !== new Set(keys).size || (bot !== null && !bot)) return null;
  const thread = plainId(threadId);
  const owner = bot === null ? undefined : plainId(bot);
  const server = serverParam(url);
  if (!thread || owner === null || server === null) return null;
  return { threadId: thread, ...(owner ? { botId: owner } : {}), ...(server ? { serverId: server } : {}) };
}

/** The canonical link to a bot a person can copy (Copy link to this bot):
 * it opens the bot's current conversation. */
export function botRefUrl(botId: string): string {
  return BOT_URL_PREFIX + encodeURIComponent(botId);
}

/** Parse a canonical bot link: `sagax://bot/<bot-id>`, the stable link
 * an external dashboard uses when it only knows the bot. Null for anything
 * else, including near-misses with extra path or query. */
export function parseBotRefUrl(value: string): { botId: string; serverId?: string } | null {
  const raw = value.trim();
  if (!raw.toLowerCase().startsWith(BOT_URL_PREFIX)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port || url.hash) return null;
  if (url.hostname.toLowerCase() !== "bot") return null;
  const keys = [...url.searchParams.keys()];
  if (keys.length > 1 || keys.some((key) => key !== "server")) return null;
  let botId: string;
  try {
    botId = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return null;
  }
  if (!botId || botId.includes("/") || url.pathname.slice(1) !== encodeURIComponent(botId)) return null;
  const bot = plainId(botId);
  const server = serverParam(url);
  if (!bot || server === null) return null;
  return server ? { botId: bot, serverId: server } : { botId: bot };
}

// A copied link also names the server it was copied on, so a device paired
// with several servers can tell them apart. The id is the server's public
// one (its environment descriptor): it identifies and grants nothing.

let linkServerId: string | undefined;

/** The connected server's id, from its descriptor. */
export function setLinkServerId(value: unknown): void {
  linkServerId = typeof value === "string" ? plainId(value) ?? undefined : undefined;
}

/** undefined when the link names no server, null when it names a bad one. */
function serverParam(url: URL): string | undefined | null {
  const server = url.searchParams.get("server");
  return server === null ? undefined : plainId(server);
}

/** What a thread's Copy link puts on the clipboard. */
export function copiedThreadUrl(ref: { botId: string; threadId: string }): string {
  return threadRefUrl(ref) + (linkServerId ? "&server=" + encodeURIComponent(linkServerId) : "");
}

/** What a bot's Copy link puts on the clipboard. */
export function copiedBotUrl(botId: string): string {
  return botRefUrl(botId) + (linkServerId ? "?server=" + encodeURIComponent(linkServerId) : "");
}

/** Whether a value is shaped like a thread link at all — even one that
 * fails strict parsing. Markdown must never hand such a URL to the shell
 * as an external link, live or dead. */
export function looksLikeThreadRefUrl(value: string): boolean {
  return value.trim().toLowerCase().startsWith(THREAD_URL_PREFIX);
}

/** A raw thread id on its own: the UUID form the server mints. */
export function isThreadUuid(value: string): boolean {
  return UUID.test(value.trim());
}

/** Resolve an address (or bare UUID) against the visible threads. The
 * link's own bot wins when it names one; otherwise the same preference a
 * #Title mention uses: the open bot's thread, then the newest, then a
 * deterministic first — flagged ambiguous so the chip can name the bot. */
export function resolveThreadRefAddress(
  threads: ThreadRefCandidate[],
  address: ThreadRefAddress,
  currentBotId?: string,
): ResolvedThreadRef | null {
  const candidates = threads.filter((thread) => thread.threadId === address.threadId);
  if (!candidates.length) return null;
  const pinned = address.botId ? candidates.filter((thread) => thread.botId === address.botId) : [];
  if (pinned.length === 1) return { ...pinned[0], title: pinned[0].title.trim(), ambiguous: false };
  if (pinned.length > 1) return pick(pinned, currentBotId);
  // a pinned owner missing from the visible threads is a dead reference:
  // never fall through to another bot's same-id thread
  if (address.botId) return null;
  return pick(candidates, currentBotId);
}

// ── sent-message serialization ─────────────────────────────────────────
// A resolvable #Title becomes a markdown link whose URL carries the thread
// id, so bots and API consumers keep the machine-readable reference. The
// label keeps the title readable; escapes keep brackets in titles parseable.

const unescapeThreadLabel = (label: string): string => label.replace(/\\(.)/g, "$1");

/** The markdown shape a thread reference is sent as. */
export function threadRefMarkdown(ref: ResolvedThreadRef): string {
  return "[" + escapeLinkLabel(ref.title) + "](" + threadRefUrl(ref) + ")";
}

export interface MarkdownLinkSpan {
  /** exact source text of the run */
  raw: string;
  /** a markdown link to a thread: label plus parsed address when valid */
  link?: { image: boolean; label: string; destination: string; address: ThreadRefAddress | null };
  /** inline or fenced code: quoted text, never rewritten */
  code?: boolean;
}

// Match each ]( to its own opening bracket. A flat label pattern
// consumes the outer bracket in "[see [docs](url)]" and misses
// "[see [docs]](url)". Pair once to avoid rescanning unmatched brackets.
function linkLabels(text: string) {
  const starts: number[] = [];
  const labels = new Map<number, number>();
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "`") {
      let end = i + 1;
      while (text[end] === "`") end++;
      const close = text.indexOf(text.slice(i, end), end);
      i = (close === -1 ? end : close + end - i) - 1;
    }
    else if (text[i] === "[") starts.push(i);
    else if (text[i] === "]") {
      const start = starts.pop();
      if (start !== undefined && text[i + 1] === "(") labels.set(start, i);
    }
  }
  return labels;
}

const INLINE_LINK_SPACE = " \t\n\r";

/** The CommonMark inline-link tail after "[label](": optional whitespace,
 * an angle-bracket destination (spaces allowed) or a bare destination with
 * balanced parentheses, optional whitespace, an optional quoted title, and
 * the closing ")". Returns the tail length plus the bare destination for
 * resolution, or null when no complete link closes here. */
function inlineLinkTail(rest: string, from: number): { tail: number; destination: string } | null {
  let at = from;
  while (at < rest.length && INLINE_LINK_SPACE.includes(rest.charAt(at))) at += 1;
  const destStart = at;
  let destination = "";
  if (rest.charAt(at) === "<") {
    const close = rest.indexOf(">", at + 1);
    if (close === -1) return null;
    destination = rest.slice(at + 1, close);
    at = close + 1;
  } else {
    let depth = 0;
    while (at < rest.length) {
      const ch = rest.charAt(at);
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        if (depth === 0) break;
        depth -= 1;
      } else if (INLINE_LINK_SPACE.includes(ch)) break;
      at += 1;
    }
    if (depth !== 0) return null;
    destination = rest.slice(destStart, at);
  }
  while (at < rest.length && INLINE_LINK_SPACE.includes(rest.charAt(at))) at += 1;
  const titleQuote = rest.charAt(at);
  if (titleQuote === '"' || titleQuote === "'") {
    const close = rest.indexOf(titleQuote, at + 1);
    if (close === -1) return null;
    at = close + 1;
  } else if (titleQuote === "(") {
    let depth = 1;
    at += 1;
    while (at < rest.length && depth > 0) {
      const ch = rest.charAt(at);
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      at += 1;
    }
    if (depth !== 0) return null;
  }
  while (at < rest.length && INLINE_LINK_SPACE.includes(rest.charAt(at))) at += 1;
  if (rest.charAt(at) !== ")") return null;
  return { tail: at + 1 - from, destination };
}

/** Split text into plain runs and the spans resolution must never touch.
 * Every markdown link is kept verbatim — a #Title inside a label would
 * nest links — and so is code: inline backticks and fenced blocks quote
 * their contents, so only plain runs carry #Title mentions. */
export function splitThreadLinkMarkdown(text: string): MarkdownLinkSpan[] {
  if (!text.includes("](") && !text.includes("`")) return [{ raw: text }];
  const labels = linkLabels(text);
  const spans: MarkdownLinkSpan[] = [];
  let plain = "";
  const flush = () => {
    if (plain) spans.push({ raw: plain });
    plain = "";
  };
  let at = 0;
  while (at < text.length) {
    const rest = text.slice(at);
    const guarded = (end: number) => {
      flush();
      spans.push({ raw: text.slice(at, end), code: true });
      at = end;
    };
    if (rest.startsWith("```")) {
      const close = rest.indexOf("```", 3);
      guarded(close === -1 ? text.length : at + close + 3);
      continue;
    }
    const ticks = /^`+/.exec(rest)?.[0];
    if (ticks) {
      const close = rest.indexOf(ticks, ticks.length);
      guarded(close === -1 ? text.length : at + close + ticks.length);
      continue;
    }
    const close = labels.get(at);
    const offset = close === undefined ? 0 : close + 2 - at;
    const tail = offset && inlineLinkTail(rest, offset);
    if (tail) {
      flush();
      const raw = rest.slice(0, offset + tail.tail);
      spans.push({ raw, link: { image: text[at - 1] === "!", label: text.slice(at + 1, close), destination: tail.destination, address: parseThreadRefUrl(tail.destination) } });
      at += raw.length;
      continue;
    }
    plain += text[at];
    at += 1;
  }
  flush();
  return spans.length ? spans : [{ raw: text }];
}


/** The text a send carries: resolvable #Title runs become canonical links;
 * existing links and unknown titles pass through untouched. */
export function serializeThreadRefs(text: string, threads: ThreadRefCandidate[], currentBotId?: string): string {
  if (!groupTitles(threads).length) return text;
  return splitThreadLinkMarkdown(text)
    .map((span) => (span.link || span.code) ? span.raw : resolveThreadRefs(span.raw, threads, currentBotId)
      .map((run) => run.ref ? threadRefMarkdown(run.ref) : run.text)
      .join(""))
    .join("");
}

/** One run of display text, linked when `ref` is set. Covers both forms a
 * message holds: a canonical markdown link (label shown, dead link kept as
 * raw text) and a #Title mention (the person's own spelling). */
export interface ThreadRefDisplaySpan {
  documentUrl?: string;
  href?: string;
  text: string;
  ref?: ResolvedThreadRef;
}

export function splitThreadRefsForDisplay(text: string, threads: ThreadRefCandidate[], currentBotId?: string): ThreadRefDisplaySpan[] {
  const spans: ThreadRefDisplaySpan[] = [];
  for (const span of splitThreadLinkMarkdown(text)) {
    if (span.link) {
      const { destination, label } = span.link;
      if (/^\/api\/threads\/[\w%!.~*'()-]+\/files\/[\w%!.~*'()-]+$/.test(destination)) {
        spans.push({ text: unescapeThreadLabel(label), documentUrl: destination });
        continue;
      }
      const ref = span.link.address ? resolveThreadRefAddress(threads, span.link.address, currentBotId) : null;
      const href = ref || span.link.image ? null : webLinkHref(destination);
      const text = unescapeThreadLabel(label);
      spans.push(ref ? { text, ref } : href ? { text, href } : { text: span.raw });
    } else if (span.code) {
      spans.push({ text: span.raw });
    } else {
      spans.push(...resolveThreadRefs(span.raw, threads, currentBotId));
    }
  }
  return spans.length ? spans : [{ text }];
}

/** The whole paste is one thread reference — a canonical link, the markdown
 * link shape messages carry, or a raw UUID — and it resolves to a visible
 * thread: the #Title token the composer holds, plus what it resolved to.
 * null when the paste is not a reference or names no known thread, so an
 * unknown id stays plain text. */
export function threadTokenFromPaste(
  pasted: string,
  threads: ThreadRefCandidate[],
  currentBotId?: string,
): { token: string; ref: ResolvedThreadRef } | null {
  const trimmed = pasted.trim();
  if (!trimmed) return null;
  const wrapped = /^\[((?:\\.|[^\\\]])*)\]\((sagax:\/\/thread\/[^()\s]*)\)$/.exec(trimmed);
  const address = wrapped
    ? parseThreadRefUrl(wrapped[2])
    : parseThreadRefUrl(trimmed) ?? (isThreadUuid(trimmed) ? { threadId: trimmed } : null);
  if (!address) return null;
  const ref = resolveThreadRefAddress(threads, address, currentBotId);
  if (!ref) return null;
  // '#Title' is the token of choice, but a numeric or '#' prefixed title
  // can never re-resolve through that spelling — those pastes hold the
  // canonical markdown link instead, which sends and displays the same.
  const title = ref.title.trim();
  const token = linkable(title) && !title.startsWith("#") ? `#${title}` : threadRefMarkdown(ref);
  return { token, ref };
}

// ── remark plugin ──────────────────────────────────────────────────────
// Splits markdown text nodes into thread-link nodes that render through
// the markdown `span` component as data-thread-* attributes. Code, links
// and images are left alone: a title inside backticks is being quoted.

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: Record<string, unknown>;
}

const OPAQUE = new Set(["link", "linkReference", "image", "imageReference", "definition", "html", "mention"]);

export const THREAD_REF_NODE = "threadRef";

function linkNode(text: string, ref: ResolvedThreadRef): MdNode {
  return {
    type: THREAD_REF_NODE,
    data: {
      hName: "span",
      hProperties: {
        "data-thread-bot": ref.botId,
        "data-thread-bot-name": ref.botName,
        "data-thread-id": ref.threadId,
        "data-thread-title": ref.title,
        "data-thread-ambiguous": ref.ambiguous ? "true" : "false",
      },
    },
    children: [{ type: "text", value: text }],
  };
}

/** A unified attacher: `remarkPlugins={[remarkThreadRefs(threads, botId)]}`. */
export function remarkThreadRefs(threads: ThreadRefCandidate[], currentBotId?: string) {
  return () => (tree: MdNode) => {
    if (!threads.length) return;
    const visit = (node: MdNode) => {
      if (!node.children || OPAQUE.has(node.type)) return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text" || typeof child.value !== "string") {
          visit(child);
          return [child];
        }
        const spans = resolveThreadRefs(child.value, threads, currentBotId);
        if (!spans.some((span) => span.ref)) return [child];
        return spans.map((span) => (span.ref ? linkNode(span.text, span.ref) : { type: "text", value: span.text }));
      });
    };
    visit(tree);
  };
}
