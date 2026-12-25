// A picture whose address the app page may not load itself (its policy,
// shared/page-policy.ts): drawn in a frame of its own, public/outside-picture.html,
// whose policy allows pictures and nothing else, not even a script. The app
// puts the picture there, so nothing a message writes can: a message brings no
// frame, and that page loads nothing by itself.
//
// It decides nothing about consent. A message's picture gets here only after
// "Load image" or Play; the product's own (a plugin's logo) gets here at once.
// It takes an <img>'s props and stands where the <img> stood.
import { useRef, useState, type CSSProperties, type ImgHTMLAttributes, type PointerEvent, type SyntheticEvent } from "react";

import { cn } from "@/lib/cn";
import { FRAMED_PAGES, pageDrawsPicture } from "../../shared/page-policy.ts";

type ImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  /** Take the picture's own size, as an <img> without a size does: "natural"
   * up to the width it has, "contain" up to its container's height too (a
   * container with `container-type: size`). Without it the class sizes the box. */
  sizing?: "natural" | "contain";
};

function sizedStyle(sizing: ImageProps["sizing"], size: { width: number; height: number } | null, style: CSSProperties | undefined): CSSProperties | undefined {
  if (!sizing || !size) return style;
  const ratio = size.width / size.height;
  const width = typeof style?.height === "number" ? `${style.height * ratio}px`
    : `min(${size.width}px, 100%${sizing === "contain" ? `, 100cqh * ${ratio}` : ""})`;
  return { width, aspectRatio: String(ratio), ...style };
}

const FRAME = "pointer-events-none absolute inset-0 block size-full border-0 bg-transparent";

/** The frame itself. `fill` puts the content in its page, once it is there. */
function PictureFrame({ lazy = false, source, fill, onFail }: { lazy?: boolean; source?: string; fill: (page: Document, frame: HTMLIFrameElement) => void; onFail?: () => void }) {
  return (
    <iframe
      src={FRAMED_PAGES.picture}
      title=""
      aria-hidden="true"
      tabIndex={-1}
      loading={lazy ? "lazy" : undefined}
      data-outside-picture={source}
      className={FRAME}
      // the page is light, and a frame of another scheme paints an opaque ground
      style={{ colorScheme: "light" }}
      onLoad={(event) => {
        const frame = event.currentTarget;
        let page: Document | null = null;
        try {
          page = frame.contentDocument;
        } catch {
          // refused: another origin's error page
        }
        if (page?.location.pathname === FRAMED_PAGES.picture) fill(page, frame);
        else onFail?.();
      }}
    />
  );
}

/** A right click goes to the picture itself, so its menu (copy, save) is the browser's own. */
function menuOnPicture(event: PointerEvent<HTMLElement>) {
  if (event.button !== 2 && !event.ctrlKey) return;
  const frame = event.currentTarget.querySelector("iframe");
  if (!frame) return;
  frame.style.pointerEvents = "auto";
  setTimeout(() => { frame.style.pointerEvents = ""; }, 400);
}

function FramedImage({ src, alt, className, style, sizing, onLoad, onError, loading, decoding: _decoding, fetchPriority: _priority, referrerPolicy: _referrer, draggable: _draggable, width, height, ...rest }: ImageProps & { src: string }) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const report = (handler: ((event: SyntheticEvent<HTMLImageElement>) => void) | undefined, image?: HTMLImageElement) =>
    handler?.({ currentTarget: image, target: image } as unknown as SyntheticEvent<HTMLImageElement>);
  return (
    <span
      {...rest}
      ref={box}
      {...(alt ? { role: "img", "aria-label": alt } : { "aria-hidden": true })}
      onPointerDownCapture={menuOnPicture}
      className={cn("relative block overflow-hidden", className)}
      style={{ ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }), ...sizedStyle(sizing, size, style) }}
    >
      <PictureFrame
        lazy={loading === "lazy"}
        source={src}
        onFail={() => report(onError)}
        fill={(page) => {
          const image = page.createElement("img");
          const look = box.current && getComputedStyle(box.current);
          image.style.objectFit = look?.objectFit ?? "";
          image.style.objectPosition = look?.objectPosition ?? "";
          image.referrerPolicy = "no-referrer";
          image.alt = "";
          image.onload = () => {
            if (image.naturalWidth && image.naturalHeight) setSize({ width: image.naturalWidth, height: image.naturalHeight });
            report(onLoad, image);
          };
          image.onerror = () => report(onError, image);
          image.src = src;
          page.body.replaceChildren(image);
        }}
      />
    </span>
  );
}

export function OutsideImage({ sizing, ...props }: ImageProps) {
  const { src } = props;
  if (!src || pageDrawsPicture(src)) return <img {...props} />;
  return <FramedImage key={src} {...props} sizing={sizing} src={src} />;
}

/** A diagram whose pictures are outside, once the person asked for them. */
export function OutsideDrawing({ svg, className }: { svg: string; className?: string }) {
  return (
    <span className={cn("relative block overflow-hidden", className)} onPointerDownCapture={menuOnPicture}>
      <PictureFrame key={svg} fill={(page) => { page.body.innerHTML = svg; }} />
    </span>
  );
}
