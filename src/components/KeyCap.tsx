/** One key cap: 20px tall, at least 20px wide, 4px corners, a hairline. */
export function KeyCap({ children }: { children: string }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 shrink-0 select-none items-center justify-center rounded border-[0.5px] border-ink/[0.12] bg-ink/[0.04] px-1 py-px font-sans text-[11px] leading-4 tabular-nums text-ink-secondary">
      {children}
    </kbd>
  );
}
