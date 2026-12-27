import { useId, useRef, useState, type ReactNode } from "react";
import { Brain, CircleAlert } from "lucide-react";
import { api, ApiError } from "@/state/store";
import { activeLocale, t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import type { LocaleKey } from "@/locales";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { TEAM_NOTE_ACTIONS, TEAM_NOTE_FIELDS, TEAM_NOTE_SECTIONS } from "@/lib/ui-layout/types";
import { UiMovableBlock, useUiCustomize, useUiZoneProps } from "./ui-customize";
import { DetailPanel } from "./DetailPanel";
import { FIELD, FieldRow, PillSelect, PILL, PRIMARY_PILL, SettingsGroup } from "./SettingsPrimitives";

export type Kind = "person" | "place" | "decision" | "term";

export interface Entry {
  id: string;
  kind: Kind;
  name: string;
  detail: string;
  aliases: string[];
  status: "accepted" | "proposed";
  source: { botId: string; botName: string; threadId: string; at: number };
  updatedAt: number;
}

export const KINDS: readonly Kind[] = ["person", "place", "decision", "term"];
export const kindOne = (kind: Kind) => t(`teamMemory.kindOne.${kind}` as LocaleKey);

function NoteBlocks({ ids, children }: { ids: readonly string[]; children: Record<string, ReactNode> }) {
  const ui = useUiCustomize();
  const saved = useUiLayout();
  const list = orderedOf((ui.active ? ui.draft : saved).zones.botPage, ids);
  return list.map(id => (
    <UiMovableBlock key={id} id={id} list={list} zoneId="botPage" nestedControls={id === "note:draft"}
      label={t(`ui.customize.item.note.${id.slice("note:".length)}` as LocaleKey)}>
      {children[id]}
    </UiMovableBlock>
  ));
}

export function TeamNoteEditor({ entry, title, query, onCancel, onClose, onConflict, onSaved }: {
  entry: Entry;
  title: string;
  query: string;
  onCancel: () => void;
  onClose: () => void;
  onConflict: (current: Entry) => void;
  onSaved: (rows: Entry[]) => void;
}) {
  const form = useId();
  const zone = useUiZoneProps("botPage");
  const [draft, setDraft] = useState({ kind: entry.kind, name: entry.name, detail: entry.detail });
  const [version, setVersion] = useState(entry);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const missing = !draft.detail.trim() ? t("teamMemory.missingText") : !draft.name.trim() ? t("teamMemory.missingName") : "";
  const save = async () => {
    if (pending.current || missing) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await api<{ entries: Entry[] }>(`/api/team-memory/${entry.id}?${query}`, {
        method: "PATCH", body: JSON.stringify({ ...draft, expectedUpdatedAt: version.updatedAt }),
      });
      onSaved(result.entries);
    } catch (cause) {
      const current = cause instanceof ApiError && cause.status === 409 ? cause.body?.entry as Entry | undefined : undefined;
      if (current?.id === entry.id) {
        setVersion(current);
        onConflict(current);
        setError(t("teamMemory.changed"));
      } else {
        setError(cause instanceof TypeError ? t("teamMemory.interrupted") : readableError(cause));
      }
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  const heading = t("teamMemory.edit");
  return (
    <DetailPanel data-team-memory-panel="" label={heading} leading={<Brain size={16} aria-hidden="true" />}
      title={heading} onClose={onClose} closeLabel={t("teamMemory.close")}
      footer={
        <div {...zone} className="ml-auto flex flex-wrap justify-end gap-2">
          <NoteBlocks ids={TEAM_NOTE_ACTIONS}>{{
            "note:cancel": <button type="button" className={PILL} disabled={saving} onClick={onCancel}>{t("common.cancel")}</button>,
            "note:save": !missing && <button form={form} type="submit" disabled={saving} className={PRIMARY_PILL}>
              {error ? t("chat.retry") : t("common.save")}
            </button>,
          }}</NoteBlocks>
        </div>
      }>
      <form {...zone} id={form} className="flex flex-col gap-5 px-4 py-5 [overflow-wrap:anywhere]"
        onSubmit={event => { event.preventDefault(); void save(); }}>
        <NoteBlocks ids={TEAM_NOTE_SECTIONS}>{{
          "note:draft": <SettingsGroup groupId="team-note-draft" title={title}>
            <fieldset disabled={saving} className="min-w-0 py-1">
              <NoteBlocks ids={TEAM_NOTE_FIELDS}>{{
                "note:kind": <div className="flex flex-col items-end gap-1.5 max-md:[&_button]:min-h-11 px-3.5 py-2.5 text-[13px]">
                  <span className="self-start">{t("ui.customize.item.note.kind")}</span>
                  <PillSelect value={draft.kind} ariaLabel={t("ui.customize.item.note.kind")}
                    options={KINDS.map(kind => ({ value: kind, label: kindOne(kind) }))}
                    onChange={kind => setDraft({ ...draft, kind })} />
                </div>,
                "note:name": <FieldRow label={t("teamMemory.name")}>
                  <input className={FIELD} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} />
                </FieldRow>,
                "note:text": <FieldRow label={t("ui.customize.item.note.text")}>
                  <textarea className={`${FIELD} h-48 resize-y`} rows={9} placeholder={t("teamMemory.prompt")}
                    value={draft.detail} onChange={event => setDraft({ ...draft, detail: event.target.value })} />
                </FieldRow>,
              }}</NoteBlocks>
              {missing && <p role="status" className="px-3.5 pb-2 text-[12px] text-danger">{missing}</p>}
              {error && <p role="alert" className="mx-3.5 mb-2 flex gap-2 rounded-xl bg-danger/10 p-2 text-[13px] text-danger">
                <CircleAlert size={16} className="shrink-0" aria-hidden="true" />{error}
              </p>}
            </fieldset>
          </SettingsGroup>,
          "note:version": <SettingsGroup groupId="team-note-version" title={t("ui.customize.item.note.version")}>
            <div className="flex flex-col gap-1.5 px-3.5 py-4 text-[13px]">
              <strong className="font-medium">{version.name}</strong>
              <p className="whitespace-pre-wrap">{version.detail}</p>
              <p className="text-ink-secondary">{kindOne(version.kind)} · {version.source.botId ? version.source.botName : t("teamMemory.you")} · {new Date(version.updatedAt).toLocaleDateString(activeLocale(), { dateStyle: "medium" })}</p>
            </div>
          </SettingsGroup>,
        }}</NoteBlocks>
      </form>
    </DetailPanel>
  );
}
