import { useId } from "react";
import { cn } from "@/lib/cn";

/** Single choice with a visual preview and native arrow-key navigation. */
export function ChoiceTiles<T extends string>({ rowId, label, badge, value, options, onChange }: {
  rowId: string;
  label: string;
  badge?: React.ReactNode;
  value: T;
  options: { value: T; label: string; icon: React.ReactNode; disabled?: boolean }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset aria-labelledby={name} data-ui-id={`settings.general.${rowId}`} data-settings-row={rowId} data-settings-rowkind="compact" className="min-w-0 px-3.5 py-2">
      <legend id={name} className="sr-only">{label}</legend>
      <div className="relative mx-auto grid max-w-[368px] auto-cols-fr grid-flow-col gap-2">
        {badge && <span className="pointer-events-none absolute -top-2 right-2">{badge}</span>}
        {options.map(option => (
          <label key={option.value} className={cn(
            "flex min-w-0 cursor-pointer flex-col items-center gap-1 text-center text-[13px] text-ink",
            option.disabled && "cursor-default text-ink-secondary",
          )}>
            <input className="peer sr-only" type="radio" name={name} value={option.value} checked={value === option.value}
              disabled={option.disabled} onChange={() => onChange(option.value)} />
            <span className={cn(
              "flex h-[79px] w-full items-center justify-center rounded-xl border peer-focus-visible:ring-2 peer-focus-visible:ring-focus",
              value === option.value ? "border-accent-text bg-selected" : "border-border bg-raised hover:bg-hover active:bg-selected",
            )}>{option.icon}</span>
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
