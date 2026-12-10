import type { Ref } from "react";
import { cn } from "@/lib/cn";

/**
 * The one frame a published page is drawn in, wherever it is shown: the
 * open page (PageSurface, over a conversation or in a window of its own)
 * and the card's thumbnail. Only a preview address previewSrc accepted is
 * ever given to it. No referrer (the bundled UI handler must never take the
 * page for the app's own request), no permissions, a transparent box in the
 * app's colour scheme. A thumbnail is inert: no focus, no pointer, lazy.
 */
export function PageFrame({ src, title = "", theme, thumbnail = false, frameRef, className, onLoad }: {
  src: string;
  title?: string;
  theme: "light" | "dark";
  thumbnail?: boolean;
  frameRef?: Ref<HTMLIFrameElement>;
  onLoad?: () => void;
  className?: string;
}) {
  return (
    <iframe
      // a new address (mode, theme, a new version) draws the frame again
      key={src}
      ref={frameRef}
      onLoad={onLoad}
      data-page-viewer-frame={thumbnail ? undefined : ""}
      data-page-thumb-frame={thumbnail ? "" : undefined}
      title={title}
      src={src}
      referrerPolicy="no-referrer"
      allow=""
      {...(thumbnail ? { tabIndex: -1, loading: "lazy" as const } : {})}
      className={cn("border-0 bg-transparent", className)}
      style={{ colorScheme: theme }}
    />
  );
}
