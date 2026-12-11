// A surface that is loading, drawn as the shape of what will land (#2595).
// One sheen sweeps the whole zone (a single animated --sweep); the bars do
// not each keep a clock. The zone stays invisible until the slow delay, so a
// load that finishes first never flashes a skeleton. The label stays in the
// status region for screen readers.
import { useEffect, useState, type ReactNode } from "react";

import { cn } from "@/lib/cn";
import { MOTION_MS } from "@/lib/motion";

/** True only after `MOTION_MS.slow`, and only while `active`. Turning
 * `active` off and on starts the wait again. */
export function useSkeletonReady(active = true): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const id = window.setTimeout(() => setShown(true), MOTION_MS.slow);
    return () => window.clearTimeout(id);
  }, [active]);
  return shown;
}

/** One grey bar. Inside a `.skeleton-zone` it reads the shared sheen. */
export function SkeletonBar({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("skeleton-bar block rounded-md bg-hover", className)} />;
}

function Zone({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const shown = useSkeletonReady(true);
  return (
    <div role="status" data-skeleton="" data-skeleton-shown={shown ? "true" : "false"} className={cn("skeleton-zone skeleton-hold", className)}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** Rows in the shape of a list: a square (an icon or a thumbnail) and two
 * lines, or `card` for rows that sit in their own rounded card. */
export function SkeletonRows({
  label,
  rows = 3,
  variant = "list",
  className,
}: {
  label: string;
  rows?: number;
  variant?: "list" | "card";
  className?: string;
}) {
  return (
    <Zone label={label} className={cn("flex flex-col", variant === "card" ? "gap-2" : "", className)}>
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          style={{ opacity: 1 - index * 0.18 }}
          className={cn(
            "flex min-w-0 items-center gap-2.5",
            variant === "card" ? "rounded-xl bg-card px-3 py-2.5" : "border-b border-hairline-weak py-2 last:border-b-0",
          )}
        >
          <SkeletonBar className="size-7 shrink-0 rounded-lg" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <SkeletonBar className="h-2.5 w-[55%]" />
            <SkeletonBar className="h-2 w-[30%]" />
          </div>
        </div>
      ))}
    </Zone>
  );
}

/** The inbox list: a circle, two lines, and the action pill. */
export function SkeletonInbox({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <Zone label={label} className="flex flex-col px-2">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} aria-hidden="true" style={{ opacity: 1 - index * 0.18 }} className="flex items-center gap-2.5 border-b border-hairline-weak py-2 last:border-b-0">
          <SkeletonBar className="size-7 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <SkeletonBar className="h-2 w-[38%]" />
            <SkeletonBar className="h-2.5 w-[70%]" />
          </div>
          <SkeletonBar className="h-[26px] w-[58px] shrink-0 rounded-full" />
        </div>
      ))}
    </Zone>
  );
}

/** A record card: the kind row, the title, and six field pairs. */
export function SkeletonRecord({ label }: { label: string }) {
  return (
    <Zone label={label} className="flex flex-col gap-3 px-1 py-1">
      <div aria-hidden="true" className="flex items-center gap-2">
        <SkeletonBar className="size-4 shrink-0 rounded" />
        <SkeletonBar className="h-2.5 w-[90px]" />
        <SkeletonBar className="ms-auto h-5 w-[62px] rounded-full" />
      </div>
      <SkeletonBar className="h-3 w-[78%]" />
      <div aria-hidden="true" className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-hairline-weak pt-2.5">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="flex flex-col gap-1.5">
            <SkeletonBar className="h-1.5 w-2/5" />
            <SkeletonBar className={index % 2 ? "h-2 w-[58%]" : "h-2 w-[72%]"} />
          </div>
        ))}
      </div>
    </Zone>
  );
}
