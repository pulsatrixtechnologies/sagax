export function wrappedImageIndex(index: number, step: -1 | 1, count: number): number {
  if (count <= 0) return 0;
  return (index + step + count) % count;
}

export type PreviewKeyAction = "close" | "previous" | "next" | "zoom-in" | "zoom-out" | "zoom-reset" | null;

export function previewKeyAction(key: string, count: number): PreviewKeyAction {
  if (key === "Escape") return "close";
  if (count > 1 && key === "ArrowLeft") return "previous";
  if (count > 1 && key === "ArrowRight") return "next";
  if (key === "+" || key === "=") return "zoom-in";
  if (key === "-" || key === "_") return "zoom-out";
  if (key === "0") return "zoom-reset";
  return null;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 6;

/** One zoom step (x1.5 in, /1.5 out), clamped; 1 means "fit". */
export function steppedZoom(zoom: number, direction: 1 | -1): number {
  const next = direction > 0 ? zoom * 1.5 : zoom / 1.5;
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
  return Math.abs(clamped - 1) < 0.01 ? 1 : Number(clamped.toFixed(3));
}
