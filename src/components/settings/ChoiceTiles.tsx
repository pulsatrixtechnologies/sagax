import { useId } from "react";
import { Check } from "lucide-react";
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
      {badge}
      <div className="mx-auto grid max-w-[368px] auto-cols-fr grid-flow-col gap-2">
        {options.map(option => (
          <label key={option.value} className={cn(
            "relative flex min-h-[79px] min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border bg-raised p-2 text-center text-[13px] text-ink hover:bg-hover active:bg-selected has-focus-visible:ring-2 has-focus-visible:ring-focus",
            option.disabled && "cursor-default text-ink-secondary",
            value === option.value ? "border-accent-text" : "border-border",
          )}>
            <input className="sr-only" type="radio" name={name} value={option.value} checked={value === option.value}
              disabled={option.disabled} onChange={() => onChange(option.value)} />
            {option.icon}
            {option.label}
            {value === option.value && <Check aria-hidden="true" size={14} className="absolute right-2 top-2 text-accent-text" />}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
