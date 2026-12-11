// One illustrated empty state (mockup section 4): a line drawing in the
// skin's tertiary ink, one accent detail, a title, a sentence, and one action.
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/cn";

export type EmptyArtKind = "inbox" | "routine" | "calendar" | "library";

/** The drawing. Strokes use currentColor (the tertiary ink on `.empty-art`);
 * the accent classes are the one coloured detail. */
export function EmptyArt({ kind }: { kind: EmptyArtKind }) {
  return (
    <svg className="empty-art" viewBox="0 0 132 88" aria-hidden="true">
      {kind === "inbox" && <InboxArt />}
      {kind === "routine" && <RoutineArt />}
      {kind === "calendar" && <CalendarArt />}
      {kind === "library" && <LibraryArt />}
    </svg>
  );
}

function InboxArt() {
  return (
    <>
      <path className="s d" d="M12 78H120" />
      <path className="s fw" d="M30 46 40 26h52l10 20v22a4 4 0 0 1-4 4H34a4 4 0 0 1-4-4z" />
      <path className="s" d="M30 46h21l5 8h20l5-8h21" />
      <path className="s" d="M48 18h36M54 11h24" opacity={0.55} />
      <circle className="a" cx="101" cy="20" r="9" />
      <path className="a" d="m97 20 3 3 5-6" />
    </>
  );
}

function RoutineArt() {
  return (
    <>
      <path className="s d" d="M12 78H120" />
      <circle className="s fw" cx="66" cy="46" r="22" />
      <path className="s" d="M66 33v13l8 5" />
      <path className="s" d="M66 27v2M66 63v2M47 46h2M83 46h2" opacity={0.6} />
      <path className="a" d="M35 37a33 33 0 0 1 57-15" />
      <path className="a" d="m93 13-1 9-9-1" />
      <circle className="af" cx="101" cy="62" r="2.5" />
      <circle className="af" cx="31" cy="60" r="1.8" opacity={0.6} />
    </>
  );
}

function CalendarArt() {
  return (
    <>
      <path className="s d" d="M12 80H120" />
      <rect className="s fw" x="30" y="16" width="72" height="58" rx="7" />
      <path className="s" d="M30 31h72M47 10v11M85 10v11" />
      <path className="s" d="M54 31v43M78 31v43M30 45.5h72M30 60h72" opacity={0.45} />
      <rect className="a d" x="57.5" y="49" width="17" height="7.5" rx="2" />
      <path className="a" d="M66 52.75h0" />
    </>
  );
}

function LibraryArt() {
  return (
    <>
      <path className="s d" d="M12 78H120" />
      <rect className="s fw" x="36" y="22" width="38" height="48" rx="5" transform="rotate(-9 55 46)" />
      <rect className="s fw" x="52" y="16" width="38" height="50" rx="5" />
      <path className="s" d="M60 28h22M60 36h22M60 44h14" />
      <rect className="s" x="60" y="52" width="14" height="8" rx="2" opacity={0.6} />
      <circle className="a" cx="96" cy="64" r="9" />
      <path className="a" d="M96 60v8M92 64h8" />
    </>
  );
}

type EmptyAction = {
  label: string;
  onClick: () => void;
  className?: string;
  [key: `data-${string}`]: string | undefined;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "className" | "children" | "type">;

/** Title, sentence (`children`), and at most one action. */
export function EmptyState({
  art,
  title,
  children,
  action,
  className,
  pageEmpty = false,
  ...rest
}: {
  art: EmptyArtKind;
  title: string;
  children?: ReactNode;
  action?: EmptyAction;
  className?: string;
  /** Keeps the page-empty markers the profile lists already assert. */
  pageEmpty?: boolean;
} & Omit<HTMLAttributes<HTMLDivElement>, "title">) {
  return (
    <div {...rest} {...(pageEmpty ? { "data-page-empty": "" } : {})} className={cn("flex flex-col items-center gap-1.5 px-6 py-8 text-center", className)}>
      <EmptyArt kind={art} />
      <div {...(pageEmpty ? { "data-page-empty-title": "" } : {})} className="text-[16px] font-medium leading-[22px] text-ink">{title}</div>
      {children ? <div className="mb-1 max-w-[30ch] text-[13px] leading-[19px] text-ink-secondary">{children}</div> : null}
      {action ? <EmptyAction action={action} /> : null}
    </div>
  );
}

function EmptyAction({ action }: { action: EmptyAction }) {
  const { label, onClick, className, ...attrs } = action;
  return <button type="button" onClick={onClick} className={cn("ui-button mt-1", className)} {...attrs}>{label}</button>;
}
