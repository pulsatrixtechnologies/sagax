// The small round dot on an avatar's corner: a bot's working, waiting,
// teammate and queued signals in the sidebar, and a person's presence
// (online, away, offline) everywhere people show. One look for both: a
// coloured disc ringed in the surface behind it, so it reads on a photo and
// on the mascot alike. A wait on the person is a hollow ring, not a full
// disc: working and waiting never differ by colour alone, since the folded
// sidebar has no words and both tones are dark in several light themes.
import { cn } from "@/lib/cn";

/** The ring of a dot on a sidebar avatar: the sidebar's ground, with the wash
 * of the row under the pointer or selected laid over it (styles.css), as the
 * Primary Bot star's. The row gives the wash (`--avatar-wash`). */
export const SIDEBAR_DOT_RING = "border-sidebar status-dot-cutout";

export type StatusDotTone = "success" | "warning" | "accent" | "queued" | "offline";

const TONE: Record<StatusDotTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  accent: "bg-accent",
  queued: "bg-sidebar-ink-secondary",
  offline: "bg-ink-secondary/55",
};

export function StatusDot({ tone, label, role, testId, className, ringClassName = SIDEBAR_DOT_RING, sizeClassName = "size-2.5", hollow = false, data }: {
  tone: StatusDotTone;
  /** Accessible name and tooltip. Absent: a decorative dot. */
  label?: string;
  /** "status" for a live signal the row announces; "img" for a still one. */
  role?: "status" | "img";
  testId?: string;
  /** Position (absolute corner) or layout. */
  className?: string;
  /** The ring takes the colour of the surface behind the avatar. */
  ringClassName?: string;
  sizeClassName?: string;
  /** A ring: a hole in the sidebar's ground at the dot's centre. */
  hollow?: boolean;
  data?: Record<`data-${string}`, string>;
}) {
  return (
    <span
      data-testid={testId}
      role={label ? role ?? "img" : undefined}
      aria-label={label}
      title={label}
      {...data}
      className={cn("rounded-full border-2", hollow && "grid place-items-center", ringClassName, TONE[tone], sizeClassName, className)}
      data-status-dot={tone}
    >
      {hollow && <span aria-hidden="true" data-dot-hole="" className="size-1/2 rounded-full bg-sidebar" />}
    </span>
  );
}
