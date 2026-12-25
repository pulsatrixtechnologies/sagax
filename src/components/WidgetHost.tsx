// The frame a widget, a chat app or a kept page's document is drawn in: the
// app's own page public/widget-frame.html, in the widget sandbox, which draws
// the document in a frame inside it (why: that page and
// src/lib/widget-guard.ts). Messages with it are the widget's own: it passes
// them both ways, so `contentWindow` stands for the widget.
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

import { WIDGET_DOCUMENT_MESSAGE, WIDGET_LOADED_MESSAGE, WIDGET_SANDBOX } from "@/lib/rich-blocks";
import { FRAMED_PAGES } from "../../shared/page-policy.ts";

/** Attributes every widget iframe carries. */
export function widgetSandboxAttributes(title: string) {
  return {
    sandbox: WIDGET_SANDBOX,
    title,
    referrerPolicy: "no-referrer" as const,
    allow: "",
    loading: "lazy" as const,
  };
}

export function WidgetHost({ frame, html, title, scheme, onLoaded, onEscaped, ...rest }: {
  frame: RefObject<HTMLIFrameElement | null>;
  /** The whole document (buildWidgetDocument). */
  html: string;
  title: string;
  /** The document's color scheme: the frames must have the same to stay clear. */
  scheme: "light" | "dark";
  /** The document is drawn, its scripts listen. */
  onLoaded?: () => void;
  /** The widget's frame went on to another page than its document. */
  onEscaped?: () => void;
  loading?: "lazy" | "eager";
  className?: string;
  style?: CSSProperties;
  "data-page-viewer-frame"?: string;
}) {
  // in the address, so the page has the scheme before its first paint; a later
  // one comes with the theme
  const [src] = useState(() => `${FRAMED_PAGES.widget}#${scheme}`);
  const [open, setOpen] = useState(false);
  const latest = useRef({ title, scheme, onLoaded, onEscaped });
  latest.current = { title, scheme, onLoaded, onEscaped };

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; again?: unknown } | null;
      if (!frame.current || event.source !== frame.current.contentWindow || data?.type !== WIDGET_LOADED_MESSAGE) return;
      if (data.again === true) latest.current.onEscaped?.();
      latest.current.onLoaded?.();
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [frame]);

  useEffect(() => {
    // an opaque origin, hence "*": the document holds nothing of the app
    if (open) frame.current?.contentWindow?.postMessage({ type: WIDGET_DOCUMENT_MESSAGE, html, title: latest.current.title, scheme: latest.current.scheme }, "*");
  }, [open, html, frame]);

  return <iframe {...widgetSandboxAttributes(title)} {...rest} ref={frame} src={src} data-widget-document={html} onLoad={() => setOpen(true)} />;
}
