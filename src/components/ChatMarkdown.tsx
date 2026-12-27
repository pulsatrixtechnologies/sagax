// Real markdown for bot bubbles: react-markdown + GFM (tables, task lists,
// strikethrough, autolinks) with a chromed code block — language label, copy
// button, lazy Shiki highlighting. Model output never reaches the DOM as raw
// HTML: no rehype-raw, so HTML in the text renders as text; Shiki's output is
// generator-escaped. A message renders once it is finished, so a code block
// highlights straight away and caches the result for the next mount.
//
// Bidi: message text is written in the user's or the model's language, which
// is independent of the UI language, so every block resolves its own
// direction from its own first strong character — one Arabic paragraph reads
// right-to-left while the English one under it does not. Code is the
// exception: fenced blocks and inline spans pin dir="ltr" and isolate
// themselves, so a snippet never reorders and never scrambles the RTL
// sentence holding it.
import { lazy, memo, Suspense, use, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
export { highlightCodeLines, HIGHLIGHT_MAX_CHARS, type CodeToken } from "./chat-code-highlight";
import Markdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { convertMathFences } from "../lib/markdown-math";
import remarkMath from "remark-math";
import { fromMarkdown, type Options as MarkdownParseOptions } from "mdast-util-from-markdown";
import {
  Check,
  Copy,
  Download,
  Hash,
  Info,
  Lightbulb,
  Maximize2,
  MessageSquareWarning,
  OctagonAlert,
  TriangleAlert,
  WrapText,
  X,
} from "lucide-react";
import { useCopyFeedback } from "@/lib/copy-text";
import { scrollMotion } from "@/lib/motion";
import { remarkBareImages } from "@/lib/remark-bare-images";
import { remarkSoftBreaks } from "@/lib/remark-soft-breaks";
import { remarkMentions, samePeers, type MentionPeer } from "@/lib/mentions";

import { codeFenceChrome, hash, remarkCodeFenceInfo } from "../lib/code-block";
import { CodeBlock, CODE_COLLAPSE_LINES } from "./CodeBlock";
export {
  CodeBlock,
  CODE_COLLAPSE_LINES,
  CODE_BUBBLE_COLLAPSE_LINES,
  HIGHLIGHT_CACHE_MAX,
  HIGHLIGHT_CACHE_MAX_CHARS,
} from "./CodeBlock";
export type { CodeBlockProps } from "./CodeBlock";
import { ChatCodeSpan, ChatFileHref, LocalFileLink } from "./ChatFileLink";
import { canOpenLocalPath, useThreadCitationAccess } from "@/lib/thread-file-links";
import { repairMarkdownTables } from "../lib/markdown-tables";
import { TRANSCRIPT_WINDOW_SIZE } from "../lib/transcript-window";
import { windowsPathDestinations } from "../../shared/markdown-windows-paths";
import { linkPlainPaths } from "../../shared/markdown-plain-paths";
import { githubRefFromProps, remarkGithubRefs } from "@/lib/github-refs";
import { GITHUB_REF_ICONS, LinkHoverCard } from "@/components/LinkHoverCard";
import { REF_PILL_CLASS } from "@/components/ref-pill";
import { RecordLink } from "@/components/RecordLink";
import { looksLikeRecordLink, parseRecordLink } from "../../shared/record-cards";
import { useThreadLinkMenu } from "@/components/ThreadLinkMenu";
import { looksLikeThreadRefUrl, parseThreadRefUrl, resolveThreadRefAddress, remarkThreadRefs } from "../lib/thread-refs";
import { looksLikePermissionLink, parsePermissionLink } from "../lib/os-permissions";
import { OsPermissionChatButton } from "./settings/OsPermissions";
import type { PreviewImage } from "./AttachmentPreview";
import { MemeImage } from "./MemeImage";
import { MarkdownImageContext } from "./markdown-image-context";
import { provideMarkdownRenderer } from "./markdown-renderer";
import { useReadingWords } from "./read-aloud-markdown";
import { AttachmentPreviewDialog, MarkdownImagePreview, type MessageAttachmentContext } from "./AttachmentPreview";
import { ThreadLink, ThreadRefsContext, threadLinkFromProps, type ThreadRefsValue } from "./ThreadRefs";
import { t } from "../lib/i18n";
import {
  headingSlug,
  isInlineRasterDataUrl,
  liftClaudeChatBlocks,
  parseArtifactPage,
  parseCalloutMarker,
  parseEmailBlock,
  richFenceKind,
  unclosedFenceOffset,
  type CalloutKind,
} from "../lib/rich-blocks";
import { cwWidgetRejection, parseCwWidgetText } from "../../shared/cw-widgets/validate.ts";
import { CwWidgetView } from "./cw/CwWidgetView";
import { ArtifactCard } from "./ArtifactCard";
import { ClaudeArtifactCard, ClaudeArtifactConsentCard } from "./ClaudeArtifactCard";
import { claudeArtifactUrl, parseArtifactConsent } from "../../shared/claude-chat-blocks";
import { EmailCard } from "./EmailCard";
import { XDraftCard, XPostList } from "./XPostCards";
import { parseXDraftFence, parseXPostsFence } from "../../shared/x-post";
import { WidgetFrame } from "./WidgetFrame";
import { ChartBlock } from "./ChartBlock";
import { RichTable, tableModelFromDelimited, tableModelFromMarkdown } from "./RichTable";
import { diagramIsSaveable } from "@/lib/diagram-save";
import { BlockActions } from "./BlockActions";
import { CANVAS_PADDING_PX, useDiagramReveal } from "./diagram-reveal";
import { DIAGRAM_PHONE_GANTT_WIDTH, DIAGRAM_PHONE_WIDTH, diagramPans, downloadBlob, exportableMermaidSource, exportFileName, inlineDiagramMaxHeight, inlineDiagramSize, isGantt, standaloneSvg, svgSize, svgTextPx } from "@/lib/diagram-view";
import { fenceBareSagaxVideos, parseSagaxVideoFence, youtubeVideoId } from "../../shared/video-widget.ts";
import { SagaxVideoFenceView } from "./video/SagaxVideoFence";
import { ChatMediaLink } from "./video/ChatMediaLink";
import { bareMediaKind, isGifHostFile } from "../../shared/bare-image-urls.ts";
import { YouTubeMiniPlayer } from "./video/YouTubeMiniPlayer";
import { readableError } from "@/lib/plain-error";
import { TechnicalDetails } from "./ApprovalParts";

// rendered mermaid SVGs, keyed by skin scheme + content hash so revisiting a
// thread re-mounts straight from cache, same idea as the code highlight cache,
// with a smaller cap because SVGs are bigger than highlighted code
import { mermaidCache } from "@/lib/mermaid-cache";
import { renderDiagram, warmDiagramRenderer } from "@/lib/diagram-frame";
import { quietSvg } from "@/lib/quiet-svg";
import { OutsideDrawing } from "./OutsideImage";
// every mermaid.render() call needs an id no earlier call used, including the
// calls that failed and may have left an orphan element behind
let mermaidRenderId = 0;

// the text size is part of the key: diagrams follow the app's text scale. So is
// the Gantt chart laid out for a phone's column (#10754).
const mermaidKey = (scheme: "dark" | "light", code: string, fontSize: number, phone: boolean) =>
  `${scheme}:${fontSize}:${phone && isGantt(code) ? "phone:" : ""}${hash(code)}`;

// A markdown link whose target is a file on this machine: bots hand over
// bot-created documents as absolute paths or file:// URLs. Web links stay
// ordinary anchors handled by the shell's window-open policy.
// A leading slash covers macOS and Linux; "C:\…" and "C:/…" cover Windows,
// where a file:// URL's pathname also arrives as "/C:/…".
const WINDOWS_PATH = /^[a-zA-Z]:[\\/]/;
const absolutePath = (value: string): string | null => {
  if (value.startsWith("/") || WINDOWS_PATH.test(value)) return value;
  return null;
};

export const localFilePath = (href?: string): string | null => {
  if (!href) return null;
  // URL schemes are case-insensitive, so FILE:// is as valid as file://
  if (/^file:\/\//i.test(href)) {
    try {
      const url = new URL(href);
      if (url.username || url.password || url.port || url.search || url.hash) return null;
      const path = decodeURIComponent(url.pathname);
      if (url.hostname && url.hostname !== "localhost") return `//${url.hostname}${path}`;
      // WHATWG file URLs spell a Windows drive as /C:/ on every host. Only
      // strip that sentinel for an actual file URL: a raw /C:/... Markdown
      // target is a distinct POSIX path and must retain its identity.
      return /^\/[a-z]:[\\/]/i.test(path) ? path.slice(1) : absolutePath(path);
    } catch {
      return null;
    }
  }
  if (href.startsWith("\\\\")) return href;
  // Forward-slash //host/path is a protocol-relative web URL in Markdown.
  // UNC remains available through backslashes or file://server/share.
  if (href.startsWith("//")) return null;
  const absolute = absolutePath(href);
  if (absolute) return absolute;
  if (href.startsWith("#") || /^[a-z][a-z\d+.-]*:/i.test(href)) return null;
  return href;
};

/** Keep only the local URL spellings our message-scoped file renderer knows
 * about; all ordinary links still use react-markdown's protocol allow-list. */
export function chatUrlTransform(value: string, key?: string): string {
  // thread links render as chips below, never as external anchors; the
  // scheme must survive the allow-list so the anchor component sees it
  if (looksLikeThreadRefUrl(value)) return value;
  // a bot's sagax://permission/<id> is a button that grants it (#2614)
  if (looksLikePermissionLink(value)) return value;
  // a record of a connected product (sagax://record/...) is a chip with a
  // card, never an external navigation (#4507)
  if (looksLikeRecordLink(value)) return value;
  // an inline raster image needs no network and runs no script; only an
  // image source may use one (a link to data: stays stripped)
  if (key === "src" && isInlineRasterDataUrl(value)) return value;
  // Markdown-to-HTML percent-encodes a destination's backslashes, so
  // C:\Users\Maus\report.md arrives as C:%5CUsers%5CMaus%5Creport.md and no
  // longer looked like a drive path: the link rendered dead and the image as
  // unavailable. Restore the separators; other escapes stay for the server's
  // single decode.
  const url = /^[a-zA-Z]:%5C/i.test(value) ? value.replace(/%5C/gi, "\\") : value;
  if (/^file:\/\//i.test(url) || WINDOWS_PATH.test(url) || url.startsWith("\\\\")) {
    return localFilePath(url) ? url : "";
  }
  return defaultUrlTransform(value);
}

/** Parse link destinations exactly as server/messages/message-file.ts does. */
function remarkWindowsPathDestinations(this: { data(): object }) {
  const data = this.data() as { fromMarkdownExtensions?: unknown[] };
  (data.fromMarkdownExtensions ??= []).push(windowsPathDestinations);
}

/** A file path written in prose or backticks becomes the same file link a Markdown link gets. */
function remarkPlainPaths() {
  return (tree: object, file: { value?: unknown }) => {
    if (typeof file.value === "string") linkPlainPaths(tree, file.value);
  };
}

// Reuse the renderer's installed GFM plugin, including literal autolinks.
const gfmParseData: {
  micromarkExtensions?: MarkdownParseOptions["extensions"];
  fromMarkdownExtensions?: MarkdownParseOptions["mdastExtensions"];
} = {};
remarkGfm.call({ data: () => gfmParseData });
const normalizationParseOptions: MarkdownParseOptions = {
  extensions: gfmParseData.micromarkExtensions,
  mdastExtensions: [...(gfmParseData.fromMarkdownExtensions ?? []), windowsPathDestinations],
};

function unwrapLinkedImages() {
  return (tree: { children?: any[] }) => {
    const visit = (node: { children?: any[] }) => {
      if (!node.children) return;
      node.children = node.children.map((child) => {
        if (child?.type === "link" && child.children?.length === 1 && child.children[0]?.type === "image") {
          const image = child.children[0];
          return { ...image, data: { ...image.data, hProperties: { ...image.data?.hProperties, "data-open-url": child.url } } };
        }
        visit(child);
        return child;
      });
    };
    visit(tree);
  };
}

// Direction is resolved here rather than delegated to HTML's dir="auto",
// because that algorithm skips any descendant carrying its own dir: a
// <blockquote dir="auto"> whose paragraphs each resolve their own direction
// finds no text left to judge and silently falls back to the app's LTR,
// putting its rule on the left of right-to-left prose. Same trap for a table
// whose cells resolve individually — the columns never reverse.
//
// Code is skipped when judging: an answer that opens with `fs.readFileSync`
// and continues in Arabic is an Arabic paragraph, not an English one.
// JS regexes cannot match on Bidi_Class, and naming scripts one at a time has
// no end to it: Hanifi Rohingya, Yezidi, Garay and Old Uyghur are all
// right-to-left, and Unicode keeps adding more. These are instead the blocks
// Unicode reserves for right-to-left letters, so the set stays correct
// without being maintained — and a plane-1 range is one comparison rather
// than a property lookup.
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/** Direction of `value`, from its first strong character (letters only —
 * digits and punctuation are directionally weak). Defaults to "ltr". */
export function textDirection(value: string): "rtl" | "ltr" {
  const strong = /\p{Letter}/u.exec(value);
  return strong && RTL_LETTER.test(strong[0]) ? "rtl" : "ltr";
}

interface HastNode {
  type?: string;
  tagName?: string;
  value?: string;
  children?: HastNode[];
}

function blockText(node: HastNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  if (node.tagName === "code" || node.tagName === "pre") return "";
  return (node.children ?? []).map(blockText).join("");
}

/** Direction a rendered block adopts, read from its own text. */
export function blockDirection(node: unknown): "rtl" | "ltr" {
  return textDirection(blockText(node as HastNode));
}

/** Props react-markdown hands a block component we only re-tag. */
interface BlockProps {
  node?: unknown;
  children?: ReactNode;
}

/** Scheme of the nearest skin, read the same way the Shiki blocks read it:
 * from the --code-color-scheme token, which resolves through any data-skin
 * subtree. Anything unreadable falls back to dark, the default skin's value. */
function mermaidScheme(element: HTMLElement | null): "dark" | "light" {
  if (!element || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return "dark";
  try {
    return window.getComputedStyle(element).getPropertyValue("--code-color-scheme").trim() === "light"
      ? "light"
      : "dark";
  } catch {
    return "dark";
  }
}

/** Props for the {@link MermaidDiagram} component. */
export interface MermaidDiagramProps {
  /** Mermaid diagram source from a fenced code block. */
  code: string;
  /** The fence has not closed (#10178). */
  pending?: boolean;
  /** The reply that holds the fence is still being written (LiveReply). */
  streaming?: boolean;
}

const MERMAID_FONT = '"Geist Variable", -apple-system, BlinkMacSystemFont, "SF UI Text", "Segoe UI", system-ui, sans-serif';
const MERMAID_DEFAULT_FONT_PX = 14;

/** The app's text size where the diagram sits, so a diagram's labels follow
 * the app text size (and window zoom) instead of a fixed 16 px. */
function mermaidFontPx(element: HTMLElement | null): number {
  if (!element || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return MERMAID_DEFAULT_FONT_PX;
  try {
    const value = Number.parseFloat(window.getComputedStyle(element).fontSize);
    return Number.isFinite(value) && value >= 8 && value <= 40 ? Math.round(value) : MERMAID_DEFAULT_FONT_PX;
  } catch {
    return MERMAID_DEFAULT_FONT_PX;
  }
}

// Every diagram type scales to its container (useMaxWidth); the inline frame
// then sets the exact size (inlineDiagramSize) so nothing overflows the column.
const MERMAID_FIT = { useMaxWidth: true } as const;
function mermaidConfig(scheme: "dark" | "light", fontSize: number, phone: boolean) {
  return {
    startOnLoad: false,
    securityLevel: "strict" as const,
    suppressErrorRendering: true,
    theme: scheme === "light" ? "default" as const : "dark" as const,
    fontFamily: MERMAID_FONT,
    themeVariables: { fontSize: `${fontSize}px` },
    flowchart: MERMAID_FIT, sequence: MERMAID_FIT, gantt: phone ? { ...MERMAID_FIT, useWidth: DIAGRAM_PHONE_GANTT_WIDTH } : MERMAID_FIT, class: MERMAID_FIT, state: MERMAID_FIT,
    er: MERMAID_FIT, journey: MERMAID_FIT, pie: MERMAID_FIT, mindmap: MERMAID_FIT, timeline: MERMAID_FIT,
    gitGraph: MERMAID_FIT, quadrantChart: MERMAID_FIT, requirement: MERMAID_FIT, sankey: MERMAID_FIT,
    xyChart: MERMAID_FIT, block: MERMAID_FIT, packet: MERMAID_FIT, architecture: MERMAID_FIT, c4: MERMAID_FIT,
  };
}

async function renderMermaid(code: string, scheme: "dark" | "light", fontSize: number, phone: boolean): Promise<string> {
  mermaidRenderId += 1;
  return renderDiagram(`omb-mermaid-${mermaidRenderId}`, code, mermaidConfig(scheme, fontSize, phone));
}

const isPhoneColumn = (width: number) => width > 0 && width < DIAGRAM_PHONE_WIDTH;

const DiagramViewer = lazy(() => import("./DiagramViewer"));

/** Width of the frame's content box and the window height, followed live
 * (sidebar, side panel and window resizes) for the inline diagram size. */
function useDiagramBox(element: HTMLElement | null): { width: number; viewport: number } | null {
  const [box, setBox] = useState<{ width: number; viewport: number } | null>(null);
  useLayoutEffect(() => {
    if (!element || typeof window === "undefined") return;
    const measure = () => {
      const width = element.clientWidth;
      const viewport = window.innerHeight;
      setBox((current) => current && current.width === width && current.viewport === viewport ? current : { width, viewport });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [element]);
  return box;
}

/**
 * Mermaid fence renderer: draws the diagram instead of highlighting its
 * source. Mermaid is a heavy import, so it loads only when a diagram fence
 * actually appears — the same lazy pattern Shiki uses. The SVG
 * mermaid.render() returns under securityLevel "strict", laid out where
 * nothing outside loads (diagram-frame.ts), is the only thing injected, and
 * without its outside addresses (quiet-svg.ts): its pictures wait for "Load
 * image", like every picture a message names. A diagram that fails to parse
 * falls back to its source with the error above it.
 *
 * Inline, the diagram fits the column: scaled to its width and under a
 * height cap (inlineDiagramSize), never past its natural size. When fitting
 * makes the labels too small to read, the frame says so and opens the full
 * window viewer (pan, zoom, export) on a click. In a phone's column the labels
 * stay 11 px or more: the kinds that cannot close up move sideways in the
 * frame, and any other drawing with smaller ones offers that viewer under it.
 *
 * @param props - Component props containing the mermaid source.
 * @returns Rendered diagram, or the source with the parse error.
 */
let drawnFontPx: number | null = null;
let drawnForPhone = false;

// Where a panning drawing was left, by source: a reply that settles replaces
// its live bubble, and the drawing must not jump back to its start (#10754).
const pannedTo = new Map<string, { left: number; focused: boolean }>();

function cachedDiagram(code: string): string | null {
  const root = typeof document === "undefined" ? null : document.documentElement;
  // the size the last diagram on screen was drawn at, else the page's own
  return mermaidCache.get(mermaidKey(mermaidScheme(root), code, drawnFontPx ?? mermaidFontPx(root), drawnForPhone)) ?? null;
}

export function MermaidDiagram({ code, pending = false, streaming = false }: MermaidDiagramProps) {
  // #10178: a fence a reply is still writing is not drawn piece by piece: each
  // partial drawing had another height and moved the text being read. The band
  // holds the place until the fence closes. A reply that was stopped inside a
  // fence is no longer streaming, so what was written still draws.
  const held = pending && streaming;
  const frame = useRef<HTMLDivElement | null>(null);
  // the drawing's box, a ref: the glide starts in the commit that draws it
  const canvas = useRef<HTMLDivElement | null>(null);
  // The frame is on screen before the drawing is, so the drawing is sized to
  // the column the moment it lands: the full width one is never laid out.
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const setFrame = useCallback((node: HTMLDivElement | null) => {
    frame.current = node;
    setHost(node);
  }, []);
  const [skinEpoch, setSkinEpoch] = useState(0);
  // a diagram drawn before paints in its first frame, in the page's scheme;
  // the effect below re-checks the scheme against the frame itself
  const [drawn, setDrawn] = useState<string | null>(() => cachedDiagram(code));
  const { svg, outside } = useMemo(() => (drawn ? quietSvg(drawn) : { svg: null, outside: false }), [drawn]);
  // the drawing whose outside pictures the person asked for
  const [allowed, setAllowed] = useState<string | null>(null);
  const full = outside && allowed === drawn ? drawn : null;
  // The source that drawing came from. A later source is not saved until it draws.
  const [svgCode, setSvgCode] = useState<string | null>(() => (cachedDiagram(code) ? code : null));
  // stable for the same SVG, so a re-render keeps the drawn diagram's DOM
  const markup = useMemo(() => (svg ? { __html: svg } : null), [svg]);
  const natural = useMemo(() => (svg ? svgSize(svg) : null), [svg]);
  const box = useDiagramBox(host);
  const phone = box !== null && isPhoneColumn(box.width);
  const textPx = phone ? ((svg && svgTextPx(svg)) || mermaidFontPx(frame.current)) : 0;
  const fitted = natural && box && box.width > 0
    ? inlineDiagramSize(natural, phone ? box.width - CANVAS_PADDING_PX : box.width, inlineDiagramMaxHeight(box.viewport), phone ? { textPx, pans: diagramPans(code) } : undefined)
    : null;
  const pans = phone && fitted !== null && fitted.width > box!.width - CANVAS_PADDING_PX;
  // a Gantt chart is laid out again when its column becomes a phone's, or stops
  const phoneGantt = phone && isGantt(code);
  const [error, setError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [viewer, setViewer] = useState<HTMLElement | null>(null);
  const { state: copied, copy } = useCopyFeedback(code);

  // Skins are stamped on <html>, a subtree could someday carry its own, so
  // watch the whole document for data-skin changes and re-render the diagram
  // in the new scheme. Both schemes stay cached, like Shiki's dual palette.
  useEffect(() => {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
    const observer = new MutationObserver(() => setSkinEpoch((epoch) => epoch + 1));
    observer.observe(document.documentElement, { subtree: true, attributeFilter: ["data-skin"] });
    return () => observer.disconnect();
  }, []);

  // A drawing already made for this source is in place before the first paint.
  // The first render looks it up with the page's text size, which is not the
  // bubble's, so the settled reply drew the band again for a frame (#10178).
  useLayoutEffect(() => {
    if (held) return;
    drawnFontPx = mermaidFontPx(frame.current);
    drawnForPhone = isPhoneColumn(frame.current?.clientWidth ?? 0);
    const cached = mermaidCache.get(mermaidKey(mermaidScheme(frame.current), code, drawnFontPx, drawnForPhone));
    if (!cached) return;
    setDrawn(cached);
    setSvgCode(code);
    setError(null);
  }, [code, skinEpoch, held, phoneGantt]);

  useEffect(() => {
    // while the fence is still written, only the renderer is made ready
    if (held) return warmDiagramRenderer();
    const scheme = mermaidScheme(frame.current);
    const fontSize = mermaidFontPx(frame.current);
    const forPhone = isPhoneColumn(frame.current?.clientWidth ?? 0);
    const key = mermaidKey(scheme, code, fontSize, forPhone);
    if (mermaidCache.get(key)) return;
    let alive = true;
    renderMermaid(code, scheme, fontSize, forPhone)
      .then((out) => {
        if (!alive) return;
        mermaidCache.set(key, out);
        setDrawn(out);
        setSvgCode(code);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        const message = readableError(cause);
        setError(message.length > 300 ? `${message.slice(0, 300)}…` : message);
      });
    return () => {
      alive = false;
    };
  }, [code, skinEpoch, held, phoneGantt]);

  // The band stands for a diagram that has neither drawn nor failed. Static
  // markup has no effects to draw it, so it keeps showing the source there.
  const failed = Boolean(error) && !held;
  const waiting = !markup && !failed && (pending || typeof window !== "undefined");
  useDiagramReveal({ canvas, code, waiting, width: box?.width, height: fitted?.height });

  useLayoutEffect(() => {
    const drawing = canvas.current;
    if (!pans || !drawing) return;
    const kept = pannedTo.get(code);
    if (kept) {
      drawing.scrollLeft = kept.left;
      // never taken from whatever was given the focus meanwhile
      if (kept.focused && document.activeElement === document.body) drawing.focus({ preventScroll: true });
      pannedTo.delete(code);
    }
    return () => {
      const focused = document.activeElement === drawing;
      if (drawing.scrollLeft || focused) pannedTo.set(code, { left: drawing.scrollLeft, focused });
    };
  }, [pans, code]);

  const openViewer = (event: { currentTarget: HTMLElement }) => setViewer(event.currentTarget);
  const canSave = diagramIsSaveable(svg, svgCode, code);
  const saveDiagram = () => {
    if (!canSave || !svg) return;
    downloadBlob(new Blob([standaloneSvg(svg)], { type: "image/svg+xml;charset=utf-8" }), exportFileName("diagram", "svg"));
  };
  const scheme = mermaidScheme(frame.current);
  const exportBackground = () => {
    try {
      const color = frame.current ? window.getComputedStyle(frame.current).backgroundColor : "";
      return color && color !== "rgba(0, 0, 0, 0)" && color !== "transparent" ? color : scheme === "light" ? "#ffffff" : "#1b1b1f";
    } catch {
      return scheme === "light" ? "#ffffff" : "#1b1b1f";
    }
  };

  // Diagrams read left-to-right whatever language surrounds them, so the
  // frame pins its own direction rather than inheriting the message's.
  return (
    <div ref={setFrame} dir="ltr" className="my-2 min-w-0 max-w-full overflow-hidden rounded-lg border border-hairline/40 bg-inset">
      {/* a narrow column puts the actions under the title instead of cutting it */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline/30 bg-raised/30 px-3 py-1.5 text-xs">
        <span title={t("chatMarkdown.mermaid")} className="shrink-0 rounded border border-hairline/40 bg-raised px-1.5 py-0.5 text-[11px] font-medium tracking-wide text-ink select-none">
          {t("chatMarkdown.mermaid")}
        </span>
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1 whitespace-nowrap">
          <BlockActions zone="diagramTools">
          {svg && !error && (
            <button
              key="expand"
              type="button"
              onClick={openViewer}
              className="inline-flex items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[11px] touch:min-h-11 touch:min-w-11 text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
              title={t("diagram.fullscreen")}
              aria-label={t("diagram.fullscreen")}
            >
              <Maximize2 size={12} aria-hidden="true" />
              <span className="hidden sm:inline">{t("diagram.expand")}</span>
            </button>
          )}
          <button
            key="source"
            type="button"
            onClick={() => setShowSource((visible) => !visible)}
            className={`inline-flex items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[11px] touch:min-h-11 touch:min-w-11 transition-colors ${
              showSource
                ? "bg-accent/15 text-accent font-medium"
                : "text-ink-secondary hover:bg-raised hover:text-ink"
            }`}
            title={showSource ? t("chatMarkdown.hideDiagramSource") : t("chatMarkdown.showDiagramSource")}
            aria-label={showSource ? t("chatMarkdown.hideDiagramSource") : t("chatMarkdown.showDiagramSource")}
            aria-pressed={showSource}
          >
            <WrapText size={12} aria-hidden="true" />
            <span className="hidden sm:inline">{showSource ? t("rich.hideSource") : t("chatMarkdown.showSource")}</span>
          </button>
          <button
            key="save"
            type="button"
            data-diagram-save=""
            disabled={!canSave}
            onClick={saveDiagram}
            className="inline-flex items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[11px] touch:min-h-11 touch:min-w-11 text-ink-secondary transition-colors hover:bg-raised hover:text-ink disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-secondary"
            title={t("diagram.exportSvg")}
            aria-label={t("diagram.exportSvg")}
          >
            <Download size={12} aria-hidden="true" />
            <span className="hidden sm:inline">{t("diagram.exportSvg")}</span>
          </button>
          <button
            key="copy"
            type="button"
            onClick={copy}
            className="inline-flex items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[11px] touch:min-h-11 touch:min-w-11 text-ink-secondary hover:bg-raised hover:text-ink transition-colors"
            title={copied === "copied" ? t("chatMarkdown.copiedClipboard") : copied === "failed" ? t("common.copyFailed") : t("diagram.copySource")}
            aria-label={copied === "copied" ? t("chatMarkdown.diagramCopiedAria") : copied === "failed" ? t("common.copyFailed") : t("chatMarkdown.copyDiagramAria")}
          >
            {copied === "failed" ? (
              <>
                <X size={12} className="text-danger" aria-hidden="true" />
                <span className="text-danger font-medium hidden sm:inline">{t("common.copyFailed")}</span>
              </>
            ) : copied === "copied" ? (
              <>
                <Check size={12} className="text-success" aria-hidden="true" />
                <span className="text-success font-medium hidden sm:inline">{t("chatMarkdown.copied")}</span>
              </>
            ) : (
              <>
                <Copy size={12} aria-hidden="true" />
                <span className="hidden sm:inline">{t("chat.copy")}</span>
              </>
            )}
          </button>
          </BlockActions>
        </div>
      </div>
      {failed && (
        <div className="px-3 pt-2">
          <p role="alert" className="text-[12px] text-danger">{t("rich.diagram.failed")}</p>
          <TechnicalDetails text={error!} />
        </div>
      )}
      {/* #10178: the place is kept from the fence's first line, the same
          640x280 box a chart reserves, until the diagram draws. */}
      {waiting && (
        <div className="px-3 py-3" role="status" aria-label={t("diagram.title")}>
          <div aria-hidden="true" data-diagram-pending="" className="aspect-[640/280] w-full rounded bg-inset/40" />
        </div>
      )}
      {markup && (
        // wider than a phone's column, it moves sideways in its frame, and the page stays still
        <div ref={canvas} {...(pans ? { "data-diagram-pan": "", role: "region", tabIndex: 0, "aria-label": t("diagram.title") } : {})}
          className={pans ? "diagram-pan min-w-0 overflow-x-auto overflow-y-hidden overscroll-x-contain p-3 focus-visible:-outline-offset-2!" : "min-w-0 overflow-hidden p-3"}>
          <div
            data-mermaid-fit={fitted ? (fitted.cramped ? "cramped" : "fit") : "pending"}
            className={fitted
              ? "relative mx-auto [&_svg]:!block [&_svg]:!h-full [&_svg]:!w-full [&_svg]:!max-w-none"
              : "relative mx-auto max-w-full [&_svg]:!h-auto [&_svg]:!max-w-full"}
            style={fitted ? { width: fitted.width, height: fitted.height } : undefined}
          >
            {full ? <OutsideDrawing svg={full} className={fitted ? "size-full" : "aspect-[4/3] w-full"} /> : <div className="size-full" dangerouslySetInnerHTML={markup} />}
            {fitted?.cramped && (
              <button
                type="button"
                onClick={openViewer}
                className="absolute inset-0 flex items-end justify-end rounded bg-transparent p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                aria-label={t("diagram.tooSmall")}
                title={t("diagram.tooSmall")}
                // on a phone the button under the drawing is the named one; a tap on the drawing still opens it
                {...(phone ? { tabIndex: -1, "aria-hidden": true } : {})}
              >
                {!phone && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-hairline/50 bg-panel/95 px-2 py-1 text-[11px] font-medium text-ink shadow-sm">
                    <Maximize2 size={12} aria-hidden="true" />
                    {t("diagram.expand")}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>
      )}
      {/* under the drawing on a phone, never over its shapes (#10754) */}
      {markup && phone && fitted?.cramped && (
        <div data-diagram-expand-under="" className="flex justify-end px-3 pb-2">
          <button type="button" onClick={openViewer} aria-label={t("diagram.tooSmall")} title={t("diagram.tooSmall")}
            className="inline-flex min-h-6 items-center gap-1 rounded-md border border-hairline/50 bg-panel px-2 py-1 text-[11px] font-medium text-ink shadow-sm touch:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
            <Maximize2 size={12} aria-hidden="true" />
            {t("diagram.expand")}
          </button>
        </div>
      )}
      {outside && !full && (
        <p className="flex flex-wrap items-center gap-2 px-3 pb-3 text-[12px] text-ink-secondary">
          {t("attach.externalHidden")}
          <button type="button" className="rounded-md border border-hairline/50 bg-panel px-2.5 py-1 text-ink hover:bg-raised" onClick={() => setAllowed(drawn)}>{t("attach.loadImage")}</button>
        </p>
      )}
      {(showSource || failed || (!svg && !waiting)) && (
        <pre className="overflow-x-auto p-3 text-[12px] leading-[18px] text-ink">{code}</pre>
      )}
      {viewer && svg && (
        <Suspense fallback={null}>
          <DiagramViewer
            svg={svg}
            full={full}
            code={code}
            title={t("diagram.title")}
            background={exportBackground()}
            renderForExport={async () => quietSvg(await renderMermaid(exportableMermaidSource(code), scheme, mermaidFontPx(frame.current), phone)).svg}
            onClose={() => setViewer(null)}
            returnFocus={viewer}
          />
        </Suspense>
      )}
    </div>
  );
}

function fileLabelText(node: HastNode): string {
  return node.value ?? node.children?.map(fileLabelText).join("") ?? "";
}

function CitedFileAccess({ filePath, botId, message, fallback, children }: {
  filePath: string; botId?: string; message: MessageAttachmentContext; fallback: ReactNode; children: ReactNode;
}) {
  const allowed = useThreadCitationAccess(message.threadId, botId, message.messageId, filePath);
  return <>{allowed ? children : fallback}</>;
}

function CitedFileLink({ filePath, botId, message, node, inlinePath, children }: {
  filePath: string; botId?: string; message: MessageAttachmentContext; node: HastNode; inlinePath: boolean; children?: ReactNode;
}) {
  const code = node.children?.length === 1 && node.children[0]?.tagName === "code";
  const label = fileLabelText(node) || filePath;
  const plain = code ? <code dir="ltr" className="ui-code-chip break-words">{label}</code> : label;
  return <CitedFileAccess filePath={filePath} botId={botId} message={message} fallback={plain}>
    {inlinePath && canOpenLocalPath(label)
      ? <ChatCodeSpan threadId={message.threadId}>{label}</ChatCodeSpan>
      : <LocalFileLink filePath={filePath} message={message}>{code ? plain : children}</LocalFileLink>}
  </CitedFileAccess>;
}

/** A GIF host's file a bot wrote on its own line: the picture itself, the
 * rendering a GIF a person sends gets, and a click opens it large. It loads at
 * once, so only an address isGifHostFile accepts comes here. */
export function BareImage({ src, name, openUrl }: { src: string; name: string; openUrl?: string }) {
  const [open, setOpen] = useState(false);
  const image: PreviewImage = { src, name, openUrl };
  return (
    <span className="my-2 block max-w-full" data-bare-image="">
      <MemeImage src={src} alt={name} onClick={() => setOpen(true)} />
      {open && <AttachmentPreviewDialog image={image} onClose={() => setOpen(false)} />}
    </span>
  );
}

export function markdownImageName(src: string, alt?: string): string {
  const supplied = alt?.trim();
  if (supplied) return supplied;
  try {
    const path = decodeURIComponent(new URL(src, "https://openmausbot.invalid").pathname);
    const name = path.split(/[\\/]/).filter(Boolean).at(-1)?.trim();
    if (name) return name;
  } catch {
    // A malformed source still gets a useful accessible fallback.
  }
  return t("attach.image");
}

export function markdownImageOpenUrl(src: string): string | undefined {
  try {
    const url = new URL(src.startsWith("//") ? `https:${src}` : src);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

// Spoiler spans: GFM parses ~~text~~ to <del>; in bot messages that content
// is usually a spoiler (answers, plot points, surprises), not a deletion —
// hide it behind a tap-to-reveal chip instead of striking it through.
// Display only: the stored markdown, exports, and the model's own context
// all keep the raw ~~text~~.
function Spoiler({ children }: { children?: ReactNode }) {
  "use memo";
  const [revealed, setRevealed] = useState(false);
  if (!revealed) {
    return (
      <span data-spoiler="" className="relative mx-px inline-block max-w-full rounded px-1 py-px align-baseline [overflow-wrap:anywhere]">
        <span
          aria-hidden="true"
          className="pointer-events-none select-none text-transparent [overflow-wrap:anywhere] [&_*]:!text-transparent [&_a]:!no-underline"
        >
          {children}
        </span>
        <button
          type="button"
          data-spoiler-cover=""
          aria-label={t("chatMarkdown.revealSpoiler")}
          title={t("chatMarkdown.revealSpoiler")}
          onClick={() => setRevealed(true)}
          className="absolute inset-0 rounded border border-ink/45 bg-ink/20"
        />
      </span>
    );
  }
  return (
    <span className="mx-px inline rounded px-1 py-px text-ink underline decoration-dotted decoration-hairline underline-offset-2">
      {children}
      <button
        type="button"
        aria-label={t("chatMarkdown.hideSpoiler")}
        title={t("chatMarkdown.hideSpoiler")}
        onClick={() => setRevealed(false)}
        className="ms-1 rounded px-0.5 text-[11px] text-ink-secondary hover:text-ink"
      >
        {t("chatMarkdown.hide")}
      </button>
    </span>
  );
}

const NO_MENTION_PEERS: readonly MentionPeer[] = [];

// A markdown image resolves its attachment by its original source offset.
const MARKDOWN_IMAGE = "![";

// A currency sign glued to its code and followed by an amount ("R$ 120",
// "US$5") is money, never a math delimiter.
const CURRENCY_DOLLAR = /(?<![$\p{L}\p{N}])(?:R|US|AU|A|CA|C|NZ|HK|SG|S|MX|NT|BZ|Z)\$(?=[ \t\u00a0]?\d)/gu;

/** Escape every single `$` that cannot delimit inline math, so prices such as
 * "$5 and $10" or "R$ 120 ... R$ 120" stay prose instead of turning the text
 * between them into a formula. Follows Pandoc's rule: an opening `$` is
 * followed by non-space, a closing `$` is preceded by non-space and not
 * followed by a digit, and the pair stays inside one paragraph. A `$` that
 * fails as a closer abandons the open span rather than skipping past it. */
function escapeLiteralDollars(text: string): string {
  const display: string[] = [];
  const hidden = text
    .replace(/\$\$[\s\S]*?\$\$/g, (math) => `\u0000OMB_MATH_${display.push(math) - 1}\u0000`)
    // Paired displays are hidden. A remaining fence would consume all following blocks.
    .replace(/\$\$/g, () => "\\$\\$")
    .replace(CURRENCY_DOLLAR, (sign) => `${sign.slice(0, -1)}\\$`);
  const literal = new Set<number>();
  const singles: number[] = [];
  for (let i = 0; i < hidden.length; i++) {
    if (hidden[i] === "\\") i++;
    else if (hidden[i] === "$") singles.push(i);
  }
  let open: number | null = null;
  for (const at of singles) {
    if (open !== null) {
      const closes = !/\s/.test(hidden[at - 1]) && !/\d/.test(hidden[at + 1] ?? "")
        && !/\n[ \t]*\n/.test(hidden.slice(open, at));
      if (closes) { open = null; continue; }
      literal.add(open);
    }
    open = /\S/.test(hidden[at + 1] ?? "") ? at : null;
    if (open === null) literal.add(at);
  }
  if (open !== null) literal.add(open);
  let escaped = "";
  for (let i = 0; i < hidden.length; i++) escaped += literal.has(i) ? "\\$" : hidden[i];
  display.forEach((math, index) => {
    escaped = escaped.split(`\u0000OMB_MATH_${index}\u0000`).join(math);
  });
  return escaped;
}

/** Convert the TeX delimiters models commonly emit into remark-math syntax.
 * Fenced and inline code are protected so examples such as `\\(x\\)` remain
 * literal. Unmatched delimiters are left untouched, and dollar signs that
 * read as money are escaped. */
export function normalizeMathDelimiters(text: string, imageOffsets?: Map<number, number>): string {
  const protectedCode: Array<{ value: string; sourceOffset: number }> = [];
  const protect = (value: string, sourceOffset: number): string => {
    const token = `\u0000OMB_CODE_${protectedCode.length}\u0000`;
    protectedCode.push({ value, sourceOffset });
    return token;
  };
  const spans: Array<{ start: number; end: number }> = [];
  const imageStarts: number[] = [];
  const visit = (node: { type: string; children?: any[]; position?: { start: { offset?: number }; end: { offset?: number } } }, protectedParent = false) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    const image = node.type === "image" || node.type === "imageReference";
    if (image && start !== undefined) imageStarts.push(start);
    // Explicit links leave their labels available for math normalization;
    // protect only the trailing destination syntax. Autolinks stay intact.
    const labelEnd = node.type === "link" && start !== undefined && text[start] === "["
      ? node.children?.at(-1)?.position?.end.offset : undefined;
    const protectedNode = node.type === "code" || node.type === "inlineCode" || node.type === "definition" || node.type === "linkReference" || node.type === "link" || (imageOffsets !== undefined && image);
    if (!protectedParent && protectedNode && start !== undefined && end !== undefined) {
      spans.push({ start: labelEnd ?? start, end });
    }
    node.children?.forEach((child) => visit(child, protectedParent || (protectedNode && labelEnd === undefined)));
  };
  visit(fromMarkdown(text, normalizationParseOptions));
  // Slice only the gaps and protected spans, never the whole prefix per token.
  const pieces: string[] = [];
  let cursor = 0;
  for (const { start, end } of spans.sort((a, b) => a.start - b.start)) {
    pieces.push(text.slice(cursor, start), protect(text.slice(start, end), start));
    cursor = end;
  }
  pieces.push(text.slice(cursor));
  text = pieces.join("");
  let normalized = escapeLiteralDollars(convertMathFences(text));
  let shift = 0;
  // oxlint-disable-next-line no-control-regex -- restore opaque code and image sentinels
  normalized = normalized.replace(/\u0000OMB_CODE_(\d+)\u0000/g, (token, index: string, at: number) => {
    const part = protectedCode[Number(index)];
    if (!part) return token;
    const { value, sourceOffset } = part;
    // A protected reference link can contain images of its own. Their raw
    // positions stay relative to that unchanged span when it is restored.
    for (const imageOffset of imageStarts) {
      if (imageOffset >= sourceOffset && imageOffset < sourceOffset + value.length) {
        imageOffsets?.set(at + shift + imageOffset - sourceOffset, imageOffset);
      }
    }
    shift += value.length - token.length;
    return value;
  });
  return normalized;
}

// Table repair and math normalization each parse the whole message on top of
// react-markdown's own parse, and what they produce depends on the text alone.
// Keep it per text, so a bubble that renders again (a thread list change under
// a message holding a '#') or mounts again (a thread revisited, the raw view
// toggled off) skips both parses. Two transcript windows' worth: the open
// thread and the one before it.
const normalizedCache = new Map<string, { source: string; imageOffsets?: Map<number, number> }>();
const NORMALIZED_CACHE_MAX = TRANSCRIPT_WINDOW_SIZE * 2;

function normalizeMessageMarkdown(text: string) {
  const cached = normalizedCache.get(text);
  if (cached) return cached;
  // Claude.ai <antArtifact> tags become the fences this renderer already
  // draws (widget, mermaid, chart, code). Lift before table repair so a
  // tag that contains pipes is not treated as a table.
  // A bare {"sagaxVideos":...} line becomes a ```video fence first.
  const lifted = liftClaudeChatBlocks(fenceBareSagaxVideos(text));
  // A near-miss table from a model renders as an unreadable run of pipes
  // unless it is repaired before parsing. Table repair moves image source
  // offsets, so image messages skip that repair but still normalize math.
  const imageOffsets = lifted.includes(MARKDOWN_IMAGE) ? new Map<number, number>() : undefined;
  const source = normalizeMathDelimiters(imageOffsets ? lifted : repairMarkdownTables(lifted), imageOffsets);
  if (normalizedCache.size >= NORMALIZED_CACHE_MAX) {
    const first = normalizedCache.keys().next().value;
    if (first !== undefined) normalizedCache.delete(first);
  }
  const normalized = { source, imageOffsets };
  normalizedCache.set(text, normalized);
  return normalized;
}

type KatexPlugin = (typeof import("rehype-katex"))["default"];

// KaTeX is a large parse of the main bundle. It loads the first time a
// message actually contains math, the same way Mermaid waits for a diagram
// fence. The stylesheet travels with that chunk, not with the first paint.
let katexPlugin: KatexPlugin | null = null;
let katexLoad: Promise<void> | null = null;

/** Load rehype-katex and, in the browser, its stylesheet. Static markup
 * tests call this first: renderToStaticMarkup does not run the effect that
 * loads it for a real message. */
export function ensureChatKatex(): Promise<void> {
  if (katexPlugin) return Promise.resolve();
  katexLoad ??= import("rehype-katex").then(async (mod) => {
    if (typeof document !== "undefined") await import("katex/dist/katex.min.css");
    katexPlugin = mod.default;
  }).catch(error => {
    katexLoad = null;
    throw error;
  });
  return katexLoad;
}

/** True when normalized markdown still has a `$` or `$$` span. Currency was
 * escaped to `\$` and code fences were restored unchanged, so a price line
 * does not match. A dollar that survived inside code may match; loading
 * KaTeX for that is cheaper than missing a real formula. */
function normalizedSourceHasMath(source: string): boolean {
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 92) {
      i += 1;
      continue;
    }
    if (source[i] !== "$") continue;
    const next = source[i + 1];
    if (next === undefined) return false;
    if (next === "$") {
      if (source.indexOf("$$", i + 2) !== -1) return true;
      i += 1;
      continue;
    }
    return source.indexOf("$", i + 1) !== -1;
  }
  return false;
}

/** Whether this message should pull in KaTeX. */
export function messageNeedsKatex(text: string): boolean {
  return normalizedSourceHasMath(normalizeMessageMarkdown(text).source);
}

/** A delivered file's name to its stored attachment path. */
export type DeliveredFiles = Readonly<Record<string, string>>;

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

// An external link: the hover card, and the thread link menu on a right
// click (assign the link to the open thread) when one is offered.
function ExternalLink({ href, github, children }: { href: string; github: ReturnType<typeof githubRefFromProps>; children?: ReactNode }) {
  "use memo";
  const linkMenu = useThreadLinkMenu(href);
  const Icon = github ? GITHUB_REF_ICONS[github.kind] : null;
  return (
    <LinkHoverCard href={href} github={github}>
      {(hoverAnchor) => {
        const anchor = linkMenu.onContextMenu ? { ...hoverAnchor, onContextMenu: linkMenu.onContextMenu } : hoverAnchor;
        return (
          <>
            {linkMenu.menu}
            {Icon ? (
              // a GitHub reference reads as a small pill. Left to right and
              // isolated, so "#2547" never turns into "2547#" in a right-to-left
              // line. The full address is the tooltip.
              <a {...anchor} href={href} target="_blank" rel="noreferrer" dir="ltr" title={href} data-github-ref={github!.kind} className={REF_PILL_CLASS}>
                <Icon size={13} aria-hidden="true" className="shrink-0 self-center text-ink-tertiary" />
                <span>{children}</span>
              </a>
            ) : (
              <a {...anchor} href={href} target="_blank" rel="noreferrer" dir="auto" className={LINK_CLASS}>
                {children}
              </a>
            )}
          </>
        );
      }}
    </LinkHoverCard>
  );
}

const LINK_CLASS = "break-words text-accent-text underline decoration-accent/40 hover:decoration-accent [unicode-bidi:isolate]";

// GitHub alerts: "> [!NOTE]" (and TIP, IMPORTANT, WARNING, CAUTION) as the
// first line of a blockquote turns it into a callout. The marker is removed
// from the text and carried as data-callout / data-callout-title.
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hProperties?: Record<string, unknown> };
}

export function remarkCallouts() {
  return (tree: MdNode) => {
    const visit = (node: MdNode) => {
      for (const child of node.children ?? []) visit(child);
      if (node.type !== "blockquote") return;
      const paragraph = node.children?.[0];
      const first = paragraph?.type === "paragraph" ? paragraph.children?.[0] : undefined;
      if (!paragraph || first?.type !== "text" || !first.value) return;
      const marker = parseCalloutMarker(first.value);
      if (!marker) return;
      const newline = first.value.indexOf("\n");
      first.value = newline === -1 ? "" : first.value.slice(newline + 1);
      if (!first.value) {
        paragraph.children = paragraph.children!.slice(1);
        // a line break right after the marker would open the body with a gap
        if (paragraph.children[0]?.type === "break") paragraph.children = paragraph.children.slice(1);
      }
      if (!paragraph.children!.length) node.children = node.children!.slice(1);
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, "data-callout": marker.kind, "data-callout-title": marker.title } };
    };
    visit(tree);
  };
}

const CALLOUT_STYLE: Record<CalloutKind, { icon: typeof Info; tone: string; label: Parameters<typeof t>[0] }> = {
  note: { icon: Info, tone: "border-[#2a78d6] text-[#2a78d6] [--callout-bg:rgb(42_120_214/0.08)]", label: "rich.callout.note" },
  tip: { icon: Lightbulb, tone: "border-success text-success [--callout-bg:color-mix(in_srgb,var(--color-success)_9%,transparent)]", label: "rich.callout.tip" },
  important: { icon: MessageSquareWarning, tone: "border-[#8a63d2] text-[#8a63d2] [--callout-bg:rgb(138_99_210/0.09)]", label: "rich.callout.important" },
  warning: { icon: TriangleAlert, tone: "border-warning text-warning [--callout-bg:color-mix(in_srgb,var(--color-warning)_9%,transparent)]", label: "rich.callout.warning" },
  caution: { icon: OctagonAlert, tone: "border-danger text-danger [--callout-bg:color-mix(in_srgb,var(--color-danger)_9%,transparent)]", label: "rich.callout.caution" },
};

export function Callout({ kind, title, dir, children }: { kind: CalloutKind; title?: string; dir?: "ltr" | "rtl"; children?: ReactNode }) {
  "use memo";
  const style = CALLOUT_STYLE[kind];
  const Icon = style.icon;
  const label = title || t(style.label);
  // Note and Important paint their border in a fixed blue or purple. That
  // color on the title sits under 4.5:1 on both schemes. The ink token is
  // already checked against the text surface; the icon keeps the accent.
  const inkTitle = kind === "note" || kind === "important";
  return (
    <div dir={dir} role="note" data-callout={kind} className={`my-2 rounded-lg border-s-[3px] bg-[var(--callout-bg)] px-3 py-2 ${style.tone}`}>
      <div className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold">
        <Icon size={14} aria-hidden="true" className="shrink-0" />
        {inkTitle ? <span data-callout-title="" className="text-ink">{label}</span> : <span>{label}</span>}
      </div>
      <div className="text-ink [&>:where(:not(:first-child))]:mt-2">{children}</div>
    </div>
  );
}

/** Scroll to an element of this message by fragment. Heading and footnote
 * ids carry a per-message prefix so two messages never collide. */
function scrollToFragment(fragment: string, prefix: string): boolean {
  if (typeof document === "undefined") return false;
  let id = fragment;
  try {
    id = decodeURIComponent(fragment);
  } catch {
    // keep the raw spelling
  }
  const target = document.getElementById(id) ?? document.getElementById(`${prefix}${id}`);
  if (!target) return false;
  target.scrollIntoView({ block: "start", behavior: scrollMotion() });
  if (target instanceof HTMLElement) {
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }
  return true;
}

const HEADING_CLASS: Record<string, string> = {
  // Scaled to the 13 px body (Perspicax v3's body step): the two top levels
  // step up, h3 to h5 hold the body size in semibold, h6 steps down.
  h1: "mt-2 text-[15px] leading-[22px] font-semibold",
  h2: "mt-2 text-[14px] font-semibold",
  h3: "mt-1.5 font-semibold",
  h4: "mt-1.5 font-semibold",
  h5: "mt-1.5 font-semibold",
  h6: "mt-1.5 text-[12px] font-semibold text-ink-secondary",
};

const nodeOffset = (node: unknown): number | undefined =>
  (node as { position?: { start?: { offset?: number } } } | undefined)?.position?.start?.offset;

// A thread link only ever comes from a "#Title" run ("#" directly before a
// title) or a canonical sagax://thread/ link, whatever case or escaping its
// scheme uses. A heading's "## " never reaches the plugin as text.
const MAY_LINK_THREAD = /#[^\s#]|sagax/i;
const NO_THREAD_REFS: ThreadRefsValue = { threads: [] };

/** Render message Markdown with math, protected code, scoped attachments, and mentions. */
function ChatMarkdownComponent({ text, message, botId, mentionPeers = NO_MENTION_PEERS, everyone = false, youtubeSendToBot, delivered, inert = false, emailDrafts = true, draftId, pendingFileAccess = false, offerSagaxCopy = false, collapseCodeAfter = CODE_COLLAPSE_LINES, streaming = false }: {
  text: string; message?: MessageAttachmentContext; botId?: string;
  /** This text is still being written (LiveReply): an open diagram waits. */
  streaming?: boolean;
  /** A room is streaming this text. The stored message will establish file access. */
  pendingFileAccess?: boolean;
  /** A stored bot reply in a direct conversation can ask for its original page. */
  offerSagaxCopy?: boolean;
  /** False when this bot's email drafts are turned off. */
  emailDrafts?: boolean;
  /** Markdown inside a declarative chat widget (src/components/widget):
   * nothing in it runs code, reaches the network on its own or offers a
   * write. An HTML ```widget, ```artifact or ```cw fence shows as code and a
   * YouTube link stays a link instead of a player. */
  inert?: boolean | "records";
  /** the composer of the surface this message is on (a record chip's "Ask" writes there) */
  draftId?: string;
  mentionPeers?: readonly MentionPeer[]; everyone?: boolean;
  /** When set, the YouTube widget can hand a fetched transcript to the bot. */
  youtubeSendToBot?: (text: string) => void;
  delivered?: DeliveredFiles;
  /** Fold a fenced block after this many lines. A chat bubble passes 16; other surfaces keep 30. */
  collapseCodeAfter?: number;
}) {
  // "#Title" mentions link to the threads the person can see (ThreadRefs);
  // @mentions were already decorated by remarkMentions, which runs first.
  // Only a message that can hold a thread link reads the thread list (use()
  // may be called conditionally), so opening or renaming a thread, renaming
  // a bot or changing the selection leaves every other bubble alone.
  const { threads, currentBotId } = MAY_LINK_THREAD.test(text) ? use(ThreadRefsContext) : NO_THREAD_REFS;
  // Table repair and math normalization, once per text (normalizeMessageMarkdown).
  const { source, imageOffsets } = normalizeMessageMarkdown(text);
  // read by the memoized img renderer: the map is rebuilt with each text
  const imageOffsetsRef = useRef(imageOffsets);
  imageOffsetsRef.current = imageOffsets;
  // A fence the message has not closed yet is still being written: widgets,
  // charts and diagrams wait for it rather than render a half document.
  const openFence = unclosedFenceOffset(source);
  // ids of headings and footnotes are unique per message
  const prefix = `m${useId().replace(/[^a-zA-Z0-9]/g, "")}-`;
  const slugs = useRef(new Map<string, number>());
  slugs.current = new Map();
  const threadId = message?.threadId;
  const messageId = message?.messageId;
  // a surface that draws its images itself (a ticket note's, through the card's route)
  const drawImage = useContext(MarkdownImageContext);

  // One components map per (message, fence state), so a
  // re-render with the same inputs keeps every custom block mounted: an
  // iframe widget or a chart is not torn down and rebuilt on each token.
  const components = useMemo<Components>(() => {
    const scopedMessage = threadId && messageId ? { threadId, messageId } : undefined;
    const copyConversation = offerSagaxCopy && botId && scopedMessage ? { botId, ...scopedMessage } : undefined;
    const pendingAt = (node: unknown) => {
      const offset = nodeOffset(node);
      return openFence >= 0 && offset !== undefined && offset >= openFence;
    };
    const heading = (tag: keyof typeof HEADING_CLASS) => function Heading({ node, children }: BlockProps) {
      const base = headingSlug(blockText(node as HastNode));
      const seen = slugs.current.get(base) ?? 0;
      slugs.current.set(base, seen + 1);
      const id = `${prefix}${seen ? `${base}-${seen}` : base}`;
      return (
        <div dir={blockDirection(node)} className={HEADING_CLASS[tag]} id={id} role="heading" aria-level={Number(tag.slice(1))}>
          {children}
          <a
            href={`#${id}`}
            onClick={(event) => {
              event.preventDefault();
              scrollToFragment(id, prefix);
            }}
            aria-label={t("rich.headingAnchor")}
            className="chat-heading-anchor ms-1.5 inline-flex align-middle text-ink-secondary"
          >
            <Hash size={12} aria-hidden="true" />
          </a>
        </div>
      );
    };
    return {
      pre(props) {
        // fenced code arrives as <pre><code class="language-x">…</code></pre>
        const { node, children, ...rest } = props;
        const child: any = Array.isArray(children) ? children[0] : children;
        const className: string = child?.props?.className ?? "";
        const lang = /language-([^\s]+)/.exec(className)?.[1] ?? "";
        // SAFETY: react-markdown hands hast data-* attributes through as string props
        const fromCode = codeFenceChrome(child?.props as Record<string, unknown> | undefined);
        const fromPre = codeFenceChrome(rest as Record<string, unknown>);
        const fenceTitle = fromCode.title ?? fromPre.title;
        const fenceLines = fromCode.highlightedLines.length > 0 ? fromCode.highlightedLines : fromPre.highlightedLines;
        const fencedBlock = (source: string, language: string) => (
          <CodeBlock code={source} lang={language} title={fenceTitle} highlightedLines={fenceLines} collapseAfter={collapseCodeAfter} />
        );
        // children can be a string OR an array of strings/nodes: flatten
        // strings only, so String() never comma-joins an array
        const flat = (n: any): string =>
          typeof n === "string" ? n : Array.isArray(n) ? n.map(flat).join("") : (n?.props?.children ? flat(n.props.children) : "");
        const code = flat(child?.props?.children).replace(/\n$/, "");
        const pending = pendingAt(node);
        // a mermaid fence is a picture, not a program: hand it to the
        // diagram renderer instead of the highlighter
        if (lang.trim().toLowerCase() === "mermaid") {
          return <MermaidDiagram code={code} pending={pending} streaming={streaming} />;
        }
        // a video card the bot wrote: ```video, or the envelope as ```json
        const videoFence = pending || inert ? null : parseSagaxVideoFence(code, lang);
        if (videoFence) return <SagaxVideoFenceView fence={videoFence} onRequestRefresh={youtubeSendToBot} />;
        const kind = inert && (richFenceKind(lang) === "widget" || richFenceKind(lang) === "cw") ? null : richFenceKind(lang);
        if (kind === "cw" && !pending) {
          const widget = parseCwWidgetText(code);
          if (widget) return <CwWidgetView widget={widget} threadId={threadId} botId={botId} />;
          // a widget the validator refused keeps its source, with the reason
          const rejection = cwWidgetRejection(code);
          if (rejection) {
            return (
              <div>
                {fencedBlock(code, lang)}
                <p role="note" className="mt-1 text-[11.5px] text-ink-secondary">
                  {t("rich.cw.invalid", { reason: t(`rich.cw.invalid.${rejection.reason}`, { family: rejection.family ?? "" }) })}
                </p>
              </div>
            );
          }
        }
        // #4638: an X draft or the posts a bot read from X
        if (kind === "x-post" && !inert) {
          const draft = parseXDraftFence(code);
          if (draft) return <XDraftCard draft={draft} pending={pending} threadId={threadId} botId={botId} messageId={messageId} />;
        }
        if (kind === "x-posts" && !inert && !pending) {
          const posts = parseXPostsFence(code);
          if (posts) return <XPostList posts={posts} threadId={threadId} botId={botId} />;
        }
        const email = kind === "email" || !kind ? parseEmailBlock(code, lang) : null;
        if (email) return <EmailCard draft={email} pending={pending} threadId={threadId} botId={botId} draftsEnabled={emailDrafts} />;
        if (kind === "widget") {
          // the engine could not open another account's claude.ai artifact
          const consent = pending ? null : parseArtifactConsent(code);
          if (consent) return <ClaudeArtifactConsentCard url={consent.url} account={consent.account} onSendToBot={youtubeSendToBot} />;
          const page = parseArtifactPage(code);
          // a claude.ai artifact is read live through the engine's session
          const claudeUrl = page?.url ? claudeArtifactUrl(page.url) : null;
          if (page && claudeUrl) {
            const offset = nodeOffset(node);
            const publishKey = !pending && offset !== undefined ? `${messageId ?? prefix}:${offset}` : undefined;
            return <ClaudeArtifactCard url={claudeUrl} title={page.title} pending={pending} publishKey={publishKey} onSendToBot={youtubeSendToBot} copyConversation={copyConversation} />;
          }
          // a YouTube page is the video itself: the player, not a page card
          const pageVideo = page?.url && !pending ? youtubeVideoId(page.url) : null;
          if (pageVideo) return <YouTubeMiniPlayer videoId={pageVideo} message={scopedMessage} onSendToBot={youtubeSendToBot} />;
          if (page) return <ArtifactCard page={page} pending={pending} />;
          return <WidgetFrame code={code} pending={pending} imperfect={lang.trim().toLowerCase() === "widget-imperfect"} />;
        }
        if (kind === "chart") return <ChartBlock code={code} pending={pending} />;
        if (kind === "csv" && !pending) {
          const model = tableModelFromDelimited(code, lang);
          if (model && model.header.length > 0) return <RichTable model={model} />;
        }
        return fencedBlock(code, lang);
      },
      img(props) {
        const { src, alt } = props;
        if (!src) {
          return <span className="text-[12px] text-danger" role="alert">{t("attach.imageUnavailable")}</span>;
        }
        const filePath = localFilePath(src) ?? undefined;
        const deliveredImage = filePath && delivered && Object.hasOwn(delivered, fileName(filePath));
        if (filePath && pendingFileAccess && !deliveredImage) return <>{alt || filePath}</>;
        const linkedTo = (props as Record<string, unknown>)["data-open-url"];
        const drawn = drawImage?.({ src, alt, ...(typeof linkedTo === "string" ? { openUrl: linkedTo } : {}) });
        if (drawn !== undefined) return drawn;
        // a GIF host's own file, its address alone on a line, is drawn as a
        // GIF a person sends is (MemeImage: whole, animated, not cropped); any
        // other bare picture address goes through the external image guard below
        const bare = (props as Record<string, unknown>)["data-bare-image"];
        if ((bare === "gif" || bare === "image") && isGifHostFile(src)) {
          const url = markdownImageOpenUrl(src);
          return <BareImage src={src} name={markdownImageName(src, alt)} openUrl={url} />;
        }
        const sourceOffset = (props as { node?: { position?: { start?: { offset?: number } } } })
          .node?.position?.start?.offset;
        const preview = (
          <MarkdownImagePreview
            src={src}
            name={markdownImageName(src, alt)}
            openUrl={markdownImageOpenUrl(typeof (props as Record<string, unknown>)["data-open-url"] === "string" ? String((props as Record<string, unknown>)["data-open-url"]) : src)}
            filePath={filePath}
            message={filePath ? scopedMessage : undefined}
            sourceOffset={sourceOffset === undefined ? undefined : imageOffsetsRef.current?.get(sourceOffset) ?? sourceOffset}
          />
        );
        return filePath && scopedMessage && !deliveredImage
          ? <CitedFileAccess filePath={filePath} botId={botId} message={scopedMessage} fallback={alt || filePath}>{preview}</CitedFileAccess>
          : preview;
      },
      code({ children }: { children?: ReactNode }) {
        // Compact monospace chip: wrap at path separators (see code-wrap.ts)
        // so a long cron or script path never falls to one glyph per line.
        // A file the conversation touched becomes a file link (#file-links).
        return <ChatCodeSpan threadId={scopedMessage?.threadId}>{children}</ChatCodeSpan>;
      },
      // markdown never emits a div itself (no raw HTML): a div with
      // data-bare-media is the player remarkBareImages put after a link to a
      // playable file; any other div is a figure of ours, drawn as is
      div(props) {
        // SAFETY: react-markdown hands hast data-* attributes through as string props
        const data = props as Record<string, unknown>;
        const url = typeof data["data-media-url"] === "string" ? data["data-media-url"] : "";
        const kind = url ? bareMediaKind(url) : null;
        if (!kind) {
          const { node: _node, children, ...rest } = props;
          return <div {...rest}>{children}</div>;
        }
        const link = data["data-media-link"] === "show"
          ? <ExternalLink href={url} github={null}>{url}</ExternalLink>
          : undefined;
        // a surface that reaches no network keeps the address as a link
        if (inert) return link ? <p>{link}</p> : null;
        return <ChatMediaLink url={url} kind={kind} link={link} message={scopedMessage} onRequestRefresh={youtubeSendToBot} />;
      },
      // markdown never emits a span itself (no raw HTML); the only
      // spans are the ones our remark plugins produced: a thread link,
      // or an @mention highlight that must keep its class and colour
      span(props) {
        // SAFETY: react-markdown hands hast data-* attributes through as string props
        const link = threadLinkFromProps(props as Record<string, unknown>);
        if (link) return <ThreadLink target={link.target} ambiguous={link.ambiguous}>{props.children}</ThreadLink>;
        const { node: _node, children, ...rest } = props;
        return <span {...rest}>{children}</span>;
      },
      a({ href, children, ...rest }: { href?: string; children?: ReactNode; node?: unknown; id?: string }) {
        // an in-message fragment (footnote, heading) scrolls in place; it is
        // never handed to the shell as a new window
        if (href?.startsWith("#")) {
          const fragment = href.slice(1);
          return (
            <a
              href={href}
              id={rest.id}
              onClick={(event) => {
                if (scrollToFragment(fragment, prefix)) event.preventDefault();
              }}
              className="text-accent-text underline decoration-accent/40 hover:decoration-accent"
            >
              {children}
            </a>
          );
        }
        // a canonical thread link is a chip whatever text carries it;
        // a dead one keeps its label as plain text rather than handing
        // the app's own scheme to the shell
        const address = href ? parseThreadRefUrl(href) : null;
        const ref = address ? resolveThreadRefAddress(threads, address, currentBotId) : null;
        if (ref) return <ThreadLink target={ref} ambiguous={ref.ambiguous}>{children}</ThreadLink>;
        if (address || (href && looksLikeThreadRefUrl(href))) return <span className="break-words">{children}</span>;
        // sagax://permission/<id>: the same one-click action as Settings >
        // Permissions; an unknown id keeps its label as plain text
        const permission = parsePermissionLink(href);
        if (permission) return <OsPermissionChatButton id={permission}>{children}</OsPermissionChatButton>;
        if (href && looksLikePermissionLink(href)) return <span className="break-words">{children}</span>;
        // sagax://record/<product>/<kind>/<id>: the chip and its card; a
        // malformed link, or a surface with no card (inert), is its text
        const record = href ? parseRecordLink(href) : null;
        if (record && inert !== true) return <RecordLink record={record} draftId={draftId}>{children}</RecordLink>;
        if (href && looksLikeRecordLink(href)) return <span className="break-words">{children}</span>;
        const localPath = localFilePath(href);
        if (localPath) {
          // a link to a file the bot delivered saves that delivered copy, so
          // the file shows once, in the text
          const copy = delivered && Object.hasOwn(delivered, fileName(localPath)) ? delivered[fileName(localPath)] : undefined;
          if (pendingFileAccess && !copy) return <>{fileLabelText(rest.node as HastNode) || localPath}</>;
          if (scopedMessage && !copy) {
            return <CitedFileLink filePath={localPath} botId={botId} message={scopedMessage} node={rest.node as HastNode} inlinePath={Boolean((rest as Record<string, unknown>)["data-cited-code"])}>{children}</CitedFileLink>;
          }
          return <LocalFileLink filePath={copy ?? localPath} name={copy ? fileName(localPath) : undefined} message={scopedMessage}>{children}</LocalFileLink>;
        }
        const claudeUrl = href && !inert ? claudeArtifactUrl(href) : null;
        if (claudeUrl) return <ClaudeArtifactCard url={claudeUrl} onSendToBot={youtubeSendToBot} copyConversation={copyConversation} />;
        const ytId = href && !inert ? youtubeVideoId(href) : null;
        if (ytId) {
          return (
            <YouTubeMiniPlayer
              videoId={ytId}
              message={scopedMessage}
              onSendToBot={youtubeSendToBot}
            />
          );
        }
        if (!href || !/^https?:\/\//i.test(href)) {
          const plain = (
            <a href={href} target="_blank" rel="noreferrer" dir="auto" className={LINK_CLASS}>
              {children}
            </a>
          );
          // a relative file name the conversation wrote opens that file
          return href ? <ChatFileHref threadId={scopedMessage?.threadId} href={href} fallback={plain}>{children}</ChatFileHref> : plain;
        }
        // SAFETY: react-markdown hands hast data-* attributes through as string props
        const github = githubRefFromProps(rest as Record<string, unknown>, href);
        return <ExternalLink href={href} github={github}>{children}</ExternalLink>;
      },
      table({ node, children }: BlockProps) {
        const model = tableModelFromMarkdown(children);
        if (!model) {
          return (
            <div className="overflow-x-auto">
              <table dir={blockDirection(node)} className="w-full border-collapse text-[12.5px]">{children}</table>
            </div>
          );
        }
        return <RichTable model={model} dir={blockDirection(node)} />;
      },
      th({ children }: { children?: ReactNode }) {
        return (
          <th className="border-b border-hairline/40 px-2 py-1.5 text-start font-semibold">{children}</th>
        );
      },
      td({ children }: { children?: ReactNode }) {
        return <td className="border-b border-hairline/20 px-2 py-1.5 align-top">{children}</td>;
      },
      p({ node, children }: BlockProps) {
        return <p dir={blockDirection(node)}>{children}</p>;
      },
      ul({ node, children, className }: BlockProps & { className?: string }) {
        // GFM task lists carry their own checkbox in place of a bullet
        const tasks = className?.includes("contains-task-list");
        return <ul dir={blockDirection(node)} className={tasks ? "space-y-1 ps-1" : "list-disc space-y-1 ps-5"}>{children}</ul>;
      },
      ol({ node, children, className, start }: BlockProps & { className?: string; start?: number }) {
        const tasks = className?.includes("contains-task-list");
        // em, not rem: some layouts draw replies at 16px with a wide face and
        // no bubble padding, so a rem gutter (ps-5) lets the first digit hang
        // out of the transcript and get clipped. 2.75em keeps "10." inside.
        return <ol start={start} dir={blockDirection(node)} className={tasks ? "space-y-1 ps-1" : "list-decimal space-y-1 ps-[2.75em]"}>{children}</ol>;
      },
      li({ node, children, className, id }: BlockProps & { className?: string; id?: string }) {
        if (className?.includes("task-list-item")) {
          // the box hangs in the margin: a flex row would make a column of
          // every word, bold run and link of the task (#10152). The item
          // takes the direction of its own text, so the margin and the box
          // stay on the same side when a neighbour runs the other way.
          return <li id={id} className="relative list-none ps-[23px]" dir={blockDirection(node)}>{children}</li>;
        }
        return <li id={id} className={id ? "scroll-mt-4" : undefined}>{children}</li>;
      },
      input({ type, checked }: { type?: string; checked?: boolean }) {
        if (type !== "checkbox") return null;
        return (
          <span
            role="checkbox"
            aria-checked={Boolean(checked)}
            aria-disabled="true"
            className={`absolute start-0 top-[3px] inline-flex size-[15px] items-center justify-center rounded-[4px] border ${checked ? "border-accent bg-accent text-accent-ink" : "border-hairline bg-panel"}`}
          >
            {checked && <Check size={11} strokeWidth={3} aria-hidden="true" />}
          </span>
        );
      },
      section({ children, className, ...rest }: BlockProps & { className?: string }) {
        // GFM footnotes arrive as <section data-footnotes>
        if ((rest as Record<string, unknown>)["data-footnotes"] !== undefined || className?.includes("footnotes")) {
          return (
            <section aria-label={t("rich.footnotes")} className="mt-3 border-t border-hairline/30 pt-2 text-[12px] text-ink-secondary [&_ol]:ps-[2.75em] [&_p]:inline">
              {children}
            </section>
          );
        }
        return <section>{children}</section>;
      },
      sup({ children }: { children?: ReactNode }) {
        return <sup className="ms-px text-[0.72em]">{children}</sup>;
      },
      h1: heading("h1"),
      h2(props: BlockProps & { className?: string; id?: string }) {
        // the footnote section's own label is visually hidden
        if (props.className?.includes("sr-only")) return <h2 id={props.id} className="sr-only">{props.children}</h2>;
        return heading("h2")(props);
      },
      h3: heading("h3"),
      h4: heading("h4"),
      h5: heading("h5"),
      h6: heading("h6"),
      blockquote({ node, children, ...rest }: BlockProps) {
        const props = rest as Record<string, unknown>;
        const kind = props["data-callout"];
        if (typeof kind === "string" && kind in CALLOUT_STYLE) {
          const title = typeof props["data-callout-title"] === "string" ? props["data-callout-title"] : "";
          return <Callout kind={kind as CalloutKind} title={title} dir={blockDirection(node)}>{children}</Callout>;
        }
        return (
          <blockquote dir={blockDirection(node)} className="border-s-2 border-hairline ps-3 text-ink-secondary [&>:where(:not(:first-child))]:mt-2">{children}</blockquote>
        );
      },
      del({ children }: { children?: ReactNode }) {
        return <Spoiler>{children}</Spoiler>;
      },
      hr() {
        return <hr className="border-hairline/40" />;
      },
    } as Components;
  }, [threadId, messageId, botId, threads, currentBotId, openFence, prefix, delivered, inert, draftId, drawImage, pendingFileAccess, offerSagaxCopy, collapseCodeAfter, streaming]);
  // KaTeX loads the first time a message actually holds math (ensureChatKatex).
  const needsMath = normalizedSourceHasMath(source);
  const [katexReady, setKatexReady] = useState(() => katexPlugin !== null);
  useEffect(() => {
    if (!needsMath) return;
    if (katexPlugin) {
      setKatexReady(true);
      return;
    }
    let alive = true;
    void ensureChatKatex().then(() => {
      if (alive) setKatexReady(true);
    }, () => {
      // Keep the formula readable as source. A later math message can retry
      // a failed download instead of inheriting a permanently rejected load.
    });
    return () => {
      alive = false;
    };
  }, [needsMath]);
  const mathPlugin = needsMath && katexReady ? katexPlugin : null;
  const readingWords = useReadingWords();
  const wideTable = /(^|\n)\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*(\n|$)/.test(source);
  return (
    <div className={wideTable ? "chat-wide min-w-0" : "min-w-0"}>
    <div className="chat-md wrap-anywhere min-w-0 [&>:where(:not(:first-child))]:mt-2">
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath, remarkWindowsPathDestinations,
          // A plain path is a file link only on a surface that can open it: the
          // message it was written in. A note's preview, a memory note, routine
          // output, a plugin's file, a widget or a streaming reply has no
          // message, and there the same path would only turn grey as an
          // unusable reference, so the scanner stays out.
          ...(message ? [remarkPlainPaths] : []),
          unwrapLinkedImages, remarkBareImages, remarkCallouts, remarkCodeFenceInfo, remarkGithubRefs, [remarkMentions, { peers: mentionPeers, everyone }], remarkThreadRefs(threads, currentBotId), remarkSoftBreaks]}
        rehypePlugins={mathPlugin ? [...readingWords, mathPlugin] : readingWords}
        remarkRehypeOptions={{ clobberPrefix: prefix }}
        urlTransform={chatUrlTransform}
        components={components}
      >
        {source}
      </Markdown>
    </div>
    </div>
  );
}

export { samePeers } from "@/lib/mentions";

export const ChatMarkdown = memo(ChatMarkdownComponent, (previous, next) => (
  previous.text === next.text
  && samePeers(previous.mentionPeers ?? NO_MENTION_PEERS, next.mentionPeers ?? NO_MENTION_PEERS)
  && previous.everyone === next.everyone
  && previous.message?.threadId === next.message?.threadId
  && previous.message?.messageId === next.message?.messageId
  && previous.youtubeSendToBot === next.youtubeSendToBot
  && previous.botId === next.botId
  && previous.emailDrafts === next.emailDrafts
  && previous.inert === next.inert
  && previous.pendingFileAccess === next.pendingFileAccess
  && previous.streaming === next.streaming
  && previous.offerSagaxCopy === next.offerSagaxCopy
  && previous.draftId === next.draftId
  && previous.collapseCodeAfter === next.collapseCodeAfter
  && sameDelivered(previous.delivered, next.delivered)
));

// The Markdown file preview draws with this renderer without importing it back.
provideMarkdownRenderer(ChatMarkdown);

function sameDelivered(previous: DeliveredFiles | undefined, next: DeliveredFiles | undefined): boolean {
  if (previous === next) return true;
  const a = Object.entries(previous ?? {});
  const b = next ?? {};
  return a.length === Object.keys(b).length && a.every(([name, path]) => b[name] === path);
}
