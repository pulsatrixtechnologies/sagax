import { cn } from "@/lib/cn";

/** The faded band behind a docked panel's round buttons, once the head's words
 * have scrolled up to them (#10218): they pass under the panel's own ground
 * instead of running through the buttons. Draw it in the panel's top bar,
 * which is its own stacking context. */
export function PanelHeadBand({ shown }: { shown: boolean }) {
  return (
    <span
      data-panel-head-band=""
      data-shown={shown || undefined}
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 -z-10 h-16 bg-linear-to-b from-[var(--bot-panel-bg)] from-70% to-transparent transition-opacity duration-micro ease-out-quint motion-reduce:transition-none",
        shown ? "opacity-100" : "opacity-0",
      )}
    />
  );
}
