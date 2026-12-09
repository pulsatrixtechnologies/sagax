import { useState } from "react";
import { Plus } from "lucide-react";
import { RECORD_ACTION, RecordEntryForm, RecordRowActions, RecordSectionStatus } from "@/components/record-window/RecordBlocks";
import { RecordList, type RecordColumn } from "@/components/record-window/RecordGrid";
import type { RecordDetail } from "@/components/useRecordDetail";
import { t } from "@/lib/i18n";
import { actionFailure, RecordActionRefused, type TicketTask } from "@/lib/record-detail";
import { RECORD_LINE_NOTE_MAX, RECORD_SUBJECT_MAX } from "../../../../shared/record-actions";

function TaskRow({ task, loading, onEdit, onToggle }: {
  task: TicketTask;
  loading: boolean;
  onEdit?: () => void;
  onToggle?: (done: boolean) => Promise<void>;
}) {
  const [checked, setChecked] = useState({ task, done: task.done });
  if (checked.task !== task) setChecked({ task, done: task.done });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toggle = async (done: boolean) => {
    if (!onToggle || busy || loading) return;
    setBusy(true);
    setError("");
    try {
      await onToggle(done);
      setChecked({ task, done });
    } catch (failure) {
      setError(actionFailure(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <label className="flex min-w-0 items-center gap-3">
          <input
            type="checkbox" checked={checked.done} disabled={!onToggle} aria-disabled={busy || loading || undefined}
            aria-busy={busy || undefined}
            className="size-4 shrink-0 accent-[var(--color-accent)] focus-visible:ring-2 focus-visible:ring-focus"
            onChange={(event) => { void toggle(event.target.checked); }}
          />
          <span className="min-w-0 break-words font-medium">{task.summary}</span>
        </label>
        {task.notes && <span className="whitespace-pre-wrap break-words text-[13px] leading-[18px] text-popover-ink-secondary">{task.notes}</span>}
        {error && <span role="alert" className="text-[13px] leading-[18px] text-danger">{error}</span>}
      </span>
      <RecordRowActions name={task.summary} onEdit={onEdit} />
    </>
  );
}

export function TicketTasksTab({ detail }: { detail: RecordDetail }) {
  const state = detail.section("tasks");
  const [form, setForm] = useState<TicketTask | null>();
  const canAdd = detail.can("task.add", true);
  const canUpdate = detail.can("task.update", true);
  const columns: RecordColumn<TicketTask>[] = [
    { id: "summary", label: t("recordWindow.tasks.summary"), text: (task) => task.summary },
    { id: "notes", label: t("recordWindow.tabs.notes"), text: (task) => task.notes },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-3 p-4" data-record-tab-panel="tasks">
      {form !== undefined && (
        <RecordEntryForm key={form?.id ?? "add"}
          fields={[
            { key: "summary", label: t("recordWindow.tasks.summary"), kind: "text", value: form?.summary, required: true, max: RECORD_SUBJECT_MAX },
            { key: "notes", label: t("recordWindow.tabs.notes"), kind: "textarea", value: form?.notes, max: RECORD_LINE_NOTE_MAX },
          ]}
          submitLabel={form ? t("recordWindow.save") : t("recordWindow.tasks.add")}
          onCancel={() => setForm(undefined)}
          onSubmit={async (values) => {
            const summary = String(values.summary ?? "").trim();
            const notes = String(values.notes ?? "");
            if (!summary) throw new RecordActionRefused(t("recordWindow.tasks.summaryRequired"));
            if (form?.id) {
              const set = {
                ...(summary !== form.summary ? { summary } : {}),
                ...(notes !== form.notes ? { notes } : {}),
              };
              if (Object.keys(set).length) await detail.write({ action: "task.update", id: form.id, set });
            } else {
              await detail.write({ action: "task.add", set: { summary, notes } });
            }
            setForm(undefined);
          }} />
      )}
      {(!state.page || state.error) && <RecordSectionStatus state={state} />}
      {state.page && (
        <RecordList label={t("recordWindow.tabs.tasks")} columns={columns} rows={state.page.lines}
          rowKey={(task) => task.id ?? JSON.stringify([task.summary, task.notes])}
          toolbar={canAdd && form === undefined ? <button type="button" className={RECORD_ACTION} onClick={() => setForm(null)}><Plus size={14} aria-hidden="true" />{t("recordWindow.tasks.add")}</button> : undefined}
          row={(task) => {
            const id = task.id;
            return <TaskRow task={task} loading={state.loading}
              onEdit={id && canUpdate ? () => setForm(task) : undefined}
              onToggle={id && canUpdate ? (done) => detail.write({ action: "task.update", id, set: { done } }) : undefined} />;
          }} />
      )}
    </div>
  );
}
