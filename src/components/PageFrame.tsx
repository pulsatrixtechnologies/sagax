import { useEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import { cn } from "@/lib/cn";

/**
 * The one frame a published page is drawn in, wherever it is shown: the
 * open page (PageSurface, over a conversation or in a window of its own)
 * and the card's thumbnail. Only a preview address previewSrc accepted is
 * ever given to it. No referrer (the bundled UI handler must never take the
 * page for the app's own request), no permissions, a transparent box in the
 * app's colour scheme. A thumbnail is inert: no focus, no pointer, lazy.
 */
export function PageFrame({ src, title = "", theme, thumbnail = false, frameRef, className, onLoad, leaving, style }: {
  src: string;
  title?: string;
  theme: "light" | "dark";
  thumbnail?: boolean;
  frameRef?: Ref<HTMLIFrameElement>;
  onLoad?: () => void;
  className?: string;
  /** The drawing a new one replaces, kept over it until that one loaded. */
  leaving?: boolean;
  style?: CSSProperties;
}) {
  return (
    <iframe
      // a new address (mode, theme, a new version) draws the frame again
      key={src}
      ref={frameRef}
      onLoad={onLoad}
      data-page-viewer-frame={thumbnail || leaving ? undefined : ""}
      data-page-thumb-frame={thumbnail ? "" : undefined}
      data-page-frame-leaving={leaving ? "" : undefined}
      aria-hidden={leaving ? true : undefined}
      title={title}
      src={src}
      referrerPolicy="no-referrer"
      allow=""
      {...(thumbnail || leaving ? { tabIndex: -1 } : {})}
      {...(thumbnail ? { loading: "lazy" as const } : {})}
      className={cn("border-0 bg-transparent", className)}
      style={{ colorScheme: theme, ...style }}
    />
  );
}

/** How long a drawing that never says it loaded keeps the one it replaces. */
export const PAGE_SWAP_MAX_MS = 4_000;

/**
 * The open page drawn again without a flash (D-20261210-026): a new address
 * (a new version, new data the page cannot take in place, a theme) loads in
 * the frame's own place, and the drawing it replaces stays over it, where it
 * was, until the new one has loaded. The new frame comes first, so it is the
 * one the page's bridge and its place talk to; the old one takes no pointer.
 */
export function PageFrameSwap({ draw = 0, ...props }: Omit<Parameters<typeof PageFrame>[0], "leaving" | "thumbnail" | "style"> & {
  /** Bumped to draw the same address again (new data the page cannot take in place). */
  draw?: number;
}) {
  const { src, onLoad } = props;
  const id = `${draw}:${src}`;
  const nodes = useRef(new Map<string, HTMLIFrameElement>());
  const [drawn, setDrawn] = useState({ id, src });
  const [leaving, setLeaving] = useState<{ id: string; src: string; box: CSSProperties } | null>(null);
  if (drawn.id !== id) {
    // the frame on screen, where it is now: it stays there until the new one loads
    const old = nodes.current.get(drawn.id);
    setDrawn({ id, src });
    setLeaving(old ? { ...drawn, box: { position: "absolute", top: old.offsetTop, left: old.offsetLeft, width: old.offsetWidth, height: old.offsetHeight, zIndex: 1, pointerEvents: "none" } } : null);
  }
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(null), PAGE_SWAP_MAX_MS);
    return () => clearTimeout(timer);
  }, [leaving]);
  const keep = (key: string) => (node: HTMLIFrameElement | null) => {
    if (node) nodes.current.set(key, node);
    else nodes.current.delete(key);
  };
  const setRef = (node: HTMLIFrameElement | null) => {
    keep(id)(node);
    const ref = props.frameRef;
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as { current: HTMLIFrameElement | null }).current = node;
  };
  return (
    <>
      <PageFrame key={id} {...props} frameRef={setRef} onLoad={() => { setLeaving(null); onLoad?.(); }} />
      {leaving && <PageFrame key={leaving.id} src={leaving.src} title={props.title} theme={props.theme} frameRef={keep(leaving.id)} className={props.className} leaving style={leaving.box} />}
    </>
  );
}
