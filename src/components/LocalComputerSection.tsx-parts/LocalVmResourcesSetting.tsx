import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";

const MIN_LOCAL_VM_MEMORY_GB = 2;
const MAX_LOCAL_VM_MEMORY_GB = 128;
const MIN_LOCAL_VM_CPUS = 1;
const MAX_LOCAL_VM_CPUS = 64;

function parseWholeInRange(value: string, min: number, max: number): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n >= min && n <= max ? n : null;
}

/** Memory and CPU for each Local VM desktop (localVm.memoryGb / localVm.cpus). */
export function LocalVmResourcesSetting({
  memoryGb,
  cpus,
  disabled,
  onSave,
}: {
  memoryGb: number;
  cpus: number;
  disabled: boolean;
  onSave: (next: { memoryGb: number; cpus: number }) => Promise<void>;
}) {
  const [memory, setMemory] = useState(String(memoryGb));
  const [cpu, setCpu] = useState(String(cpus));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!dirty) {
      setMemory(String(memoryGb));
      setCpu(String(cpus));
    }
  }, [memoryGb, cpus, dirty]);

  const save = async () => {
    if (!dirty || saving) return;
    const nextMemory = parseWholeInRange(memory, MIN_LOCAL_VM_MEMORY_GB, MAX_LOCAL_VM_MEMORY_GB);
    const nextCpus = parseWholeInRange(cpu, MIN_LOCAL_VM_CPUS, MAX_LOCAL_VM_CPUS);
    if (nextMemory === null || nextCpus === null) {
      setError(t("vm.resources.range"));
      return;
    }
    setSaving(true);
    try {
      await onSave({ memoryGb: nextMemory, cpus: nextCpus });
      setMemory(String(nextMemory));
      setCpu(String(nextCpus));
      setDirty(false);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("vm.resources.error"));
    } finally {
      setSaving(false);
    }
  };

  const field = (
    id: string,
    label: string,
    value: string,
    setValue: (next: string) => void,
    min: number,
    max: number,
    unit: string,
  ) => (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="text-[13px] text-ink">{label}</label>
      <div
        className={cn(
          "flex w-[120px] shrink-0 items-center rounded-lg border bg-control",
          error ? "border-danger/60" : "border-hairline/40 focus-within:border-focus",
        )}
      >
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={1}
          inputMode="numeric"
          value={value}
          disabled={disabled || saving}
          aria-invalid={Boolean(error)}
          onChange={(event) => {
            setValue(event.target.value);
            setDirty(true);
            setError("");
          }}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-[13px] tabular-nums text-ink focus:outline-none disabled:opacity-50"
        />
        <span className="pr-2.5 text-[12.5px] text-ink-secondary">{unit}</span>
      </div>
    </div>
  );

  return (
    <div className="mt-3 flex flex-col gap-2" data-local-vm-resources="">
      <div className="text-[11.5px] text-ink-secondary">{t("vm.resources.detail")}</div>
      {field("local-vm-memory", t("vm.resources.memory"), memory, setMemory, MIN_LOCAL_VM_MEMORY_GB, MAX_LOCAL_VM_MEMORY_GB, t("vm.resources.gb"))}
      {field("local-vm-cpus", t("vm.resources.cpus"), cpu, setCpu, MIN_LOCAL_VM_CPUS, MAX_LOCAL_VM_CPUS, t("vm.resources.cores"))}
      {error ? (
        <p role="alert" className="text-[12px] text-danger">{error}</p>
      ) : null}
    </div>
  );
}
