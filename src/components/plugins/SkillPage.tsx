// Plugins > Manage > a private skill, after the reference's skill page: a
// header (icon, name, "Private skill"), Delete Skill, the description, then
// Name, Description and Instructions with Save. A new skill opens the same
// page empty. A skill a marketplace plugin or the organization brought is
// read here and changed where it came from. #2104 (JC 2026-11-06, identical
// to Grok Bot): filled fields, a red "Delete Skill" pill, "Publish" as an
// outlined pill whose menu hands the SKILL.md out (copy it, save the file:
// there is no organization library a desktop publishes to), Save in a bar
// under the page, on only once something changed.
import { preventImeSubmit } from "@/lib/ime-composing";
import { skillScanWarningText } from "@/lib/skill-scan-warning";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Copy, Download, FileText, Link2, Loader2 } from "lucide-react";

import { useConfirm } from "@/components/ConfirmProvider";
import { api } from "@/state/store";
import { t } from "@/lib/i18n";
import { composeSkillMd, isSkillName, parseSkillMd } from "../../../shared/skill-md";
import type { SkillsLibrarySkillWire } from "../../../shared/wire";
import { MarkdownEditor } from "../markdown/MarkdownEditor";
import type { Crumb } from "../Breadcrumb";
import { PluginPageHeader } from "./PluginParts";
import { PillTabs } from "../PillTabs";
import { DetailHeader, DetailsBlock, FileExplorer, sourceLine, UpdateNote, VersionPill, DETAIL_BODY, HEADER_ACTION } from "./DetailParts";
import { PLUGINS } from "./plugins-style";
import { cn } from "@/lib/cn";
import { MENU_FIT_ROW, MENU_ROW, MENU_SURFACE } from "../menu-look";
import { copyText } from "@/lib/copy-text";
import { AnchoredMenu, useAnchoredDismiss } from "../AnchoredMenu";
import { enginesLine } from "@/lib/capabilities";
import { readableError } from "@/lib/plain-error";
import { BotSwitchList } from "./BotsForView";
import { setLibraryAssignment } from "@/lib/skills-ui";
import { Switch } from "../SettingsPrimitives";

export interface SkillPageProps {
  basePath?: "/api/skills-library" | "/api/me/skills-library";
  /** absent: a new skill */
  skill?: SkillsLibrarySkillWire;
  bots?: readonly { id: string; name: string }[];
  /** why it cannot be changed here (a plugin or the organization brought
   * it, or the viewer is not the owner); absent: it can */
  readOnlyReason?: string;
  onBack: () => void;
  /** the pages above this one in the panel (the breadcrumb) */
  trail?: readonly Crumb[];
  /** after Save: the skill's name (it may have changed) */
  onSaved: (name: string) => Promise<unknown> | void;
  onDeleted: () => Promise<unknown> | void;
  /** where it comes from, in words (the grey line); absent: "Private skill" */
  sourceLabel?: string;
  /** #4504: the update waiting (the page says the versions and the notes, with the one Update) */
  update?: { from?: string; to?: string; notes?: string; running: boolean; onUpdate?: () => void };
}

type SkillTab = "overview" | "contents";

/** Hands a text out as a file (the same save a Publish menu does). */
function saveTextFile(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fieldClass = cn(PLUGINS.field, "min-h-[46px] rounded-[14px] px-[17px] py-3 text-[14px] leading-[22px]");
const labelClass = "px-2 text-[13px] leading-5 text-ink-secondary";

export function SkillPage({ skill, bots = [], readOnlyReason, onBack, trail, onSaved, onDeleted, sourceLabel, update, basePath = "/api/skills-library" }: SkillPageProps) {
  const confirm = useConfirm();
  const creating = !skill;
  const [loaded, setLoaded] = useState(creating);
  const [name, setName] = useState(skill?.name ?? "");
  const [description, setDescription] = useState(skill?.description ?? "");
  const [instructions, setInstructions] = useState("");
  const [enabled, setEnabled] = useState(skill?.enabled ?? false);
  const [busy, setBusy] = useState<"save" | "delete" | "toggle" | "assign" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [tab, setTab] = useState<SkillTab>("overview");
  // what was loaded: Save stays off until the text differs from it
  const [baseline, setBaseline] = useState({ name: skill?.name ?? "", description: skill?.description ?? "", instructions: "" });

  // Refreshing recipients replaces the listing. Keep the open draft intact.
  const savedName = skill?.name;
  const savedDescription = skill?.description;
  useEffect(() => {
    if (!savedName) return;
    let cancelled = false;
    setLoaded(false);
    api(`${basePath}/${encodeURIComponent(savedName)}`)
      .then((result) => {
        if (cancelled) return;
        const parsed = parseSkillMd(typeof result.text === "string" ? result.text : "");
        if ("error" in parsed) {
          const text = typeof result.text === "string" ? result.text : "";
          setInstructions(text);
          setBaseline({ name: savedName, description: savedDescription ?? "", instructions: text });
        } else {
          setName(parsed.name);
          setDescription(parsed.description);
          setInstructions(parsed.body.trim());
          setBaseline({ name: parsed.name, description: parsed.description, instructions: parsed.body.trim() });
        }
        setLoaded(true);
      })
      .catch((cause) => !cancelled && setError(readableError(cause)));
    return () => {
      cancelled = true;
    };
  }, [savedName, savedDescription, basePath]);
  useEffect(() => setEnabled(skill?.enabled ?? false), [skill?.enabled]);

  const readOnly = Boolean(readOnlyReason);
  const nameOk = isSkillName(name.trim());
  const dirty = creating || name !== baseline.name || description !== baseline.description || instructions !== baseline.instructions;
  const canSave = !readOnly && loaded && dirty && nameOk && description.trim() !== "" && busy === null;
  const skillMd = () => composeSkillMd(null, { name: name.trim(), description, body: instructions });

  const save = async () => {
    setBusy("save");
    setError(null);
    setSaved(false);
    try {
      if (creating) {
        await api(basePath, { method: "POST", body: JSON.stringify({ text: composeSkillMd(null, { name: name.trim(), description, body: instructions }) }) });
      } else {
        await api(`${basePath}/${encodeURIComponent(skill.name)}`, {
          method: "PUT",
          body: JSON.stringify({ name: name.trim(), description: description.trim(), instructions }),
        });
      }
      setSaved(true);
      setBaseline({ name, description, instructions });
      await onSaved(name.trim());
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!skill || !(await confirm({ title: t("connectApps.skill.deleteConfirm", { name: skill.name }), confirmLabel: t("common.delete"), tone: "danger" }))) return;
    setBusy("delete");
    setError(null);
    try {
      await api(`${basePath}/${encodeURIComponent(skill.name)}`, { method: "DELETE" });
      await onDeleted();
    } catch (cause) {
      setError(readableError(cause));
      setBusy(null);
    }
  };

  // Turning it on is the review: bots it is assigned to follow it then.
  const toggle = async () => {
    if (!skill) return;
    setBusy("toggle");
    setError(null);
    try {
      await api(`${basePath}/${encodeURIComponent(skill.name)}`, { method: "PATCH", body: JSON.stringify({ enabled: !enabled }) });
      setEnabled(!enabled);
      await onSaved(skill.name);
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  const assigned = new Set(skill?.assignedBots?.map(bot => bot.id));
  const assign = async (botId: string, on: boolean) => {
    if (!skill || busy || readOnly) return;
    setBusy("assign");
    setError(null);
    try {
      if (basePath === "/api/me/skills-library") {
        await api(`/api/bots/${encodeURIComponent(botId)}/skills/${encodeURIComponent(skill.name)}`, {
          method: "PATCH", body: JSON.stringify({ personalLink: on ? "attach" : "me" }),
        });
      } else {
        await setLibraryAssignment(api, botId, skill.name, on);
      }
      await onSaved(skill.name);
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  const title = creating ? t("connectApps.skill.new") : skill.name;
  const tabs: SkillTab[] = skill ? ["overview", "contents"] : ["overview"];
  const filesBase = skill ? `${basePath}/${encodeURIComponent(skill.name)}/files` : "";
  const detailRows = skill ? [
    { label: t("connectApps.detail.source"), value: sourceLabel ?? t("connectApps.skill.private") },
    ...(skill.version ? [{ label: t("connectApps.detail.version"), value: skill.version }] : []),
  ] : [];
  return (
    <>
      <PluginPageHeader title={title} trail={trail} onBack={onBack} named />
      <div className={DETAIL_BODY} data-plugins-skill={skill?.name ?? "new"}>
        <DetailHeader
          attrs={{ "data-skill-head": "" }}
          icon={<div className="flex size-14 shrink-0 items-center justify-center rounded-[14px] border-[0.5px] border-ink/10 bg-card text-ink-secondary"><FileText size={20} aria-hidden="true" /></div>}
          name={title}
          line={skill ? sourceLine([sourceLabel ?? t("connectApps.skill.private"), skill.version]) : undefined}
          actions={skill ? (
            <>
              {update?.onUpdate && (
                <button type="button" data-plugin-action="update" disabled={update.running || busy !== null} onClick={update.onUpdate} className={cn(PLUGINS.fillPill, HEADER_ACTION)}>
                  {update.running ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : null}
                  {t("connectApps.plugin.update")}
                </button>
              )}
              <span data-skill-enabled="" className="flex items-center gap-2">
                {busy === "toggle" && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
                <Switch checked={enabled} disabled={busy !== null || !loaded} onClick={() => void toggle()} aria-label={t(enabled ? "connectApps.skill.turnOff" : "connectApps.skill.turnOn")} title={t(enabled ? "connectApps.skill.on" : "connectApps.skill.off")} />
              </span>
              <PublishMenu disabled={!loaded} fileName={`${name.trim() || skill.name}.md`} text={skillMd} />
              {!readOnly && (
                <button
                  type="button"
                  data-skill-delete
                  disabled={busy !== null}
                  onClick={() => void remove()}
                  className={PLUGINS.dangerPill}
                >
                  {busy === "delete" && <Loader2 size={13} className="animate-spin" />} {t("connectApps.skill.delete")}
                </button>
              )}
            </>
          ) : undefined}
        />

        {tabs.length > 1 && (
          <PillTabs variant="line" tabs={tabs} tab={tab} onTab={setTab} ariaLabel={title} idPrefix="skill"
            label={(id) => t(id === "overview" ? "connectApps.detail.tab.overview" : "connectApps.detail.tab.contents")}
            tabAttributes={(id) => ({ "data-skill-tab": id })} />
        )}

        {tab === "contents" && skill ? (
          <FileExplorer
            listUrl={filesBase}
            extra={[{ path: "SKILL.md", kind: "text" }]}
            pill={<VersionPill name={skill.name} version={skill.version ?? undefined} current={!update} />}
            onDownload={() => saveTextFile(`${name.trim() || skill.name}.md`, skillMd())}
          />
        ) : (
          <>
        {skill && !enabled && <p className="text-[12px] text-ink-secondary">{t("connectApps.skill.reviewHint")}</p>}
        {readOnlyReason && <p role="note" className="rounded-[12px] bg-card px-3.5 py-2.5 text-[13px] text-ink-secondary">{readOnlyReason}</p>}
        {skill && skill.warnings.length > 0 && <ul className="list-disc pl-5 text-[12px] text-warning">{skill.warnings.map((warning) => <li key={warning}>{skillScanWarningText(warning)}</li>)}</ul>}

        {skill && !readOnly && bots.length > 0 && (
          <fieldset className="flex min-w-0 flex-col gap-2.5" aria-busy={busy === "assign"}>
            <legend className={cn(labelClass, "mb-2.5")}>{t("connectApps.entry.bots")}</legend>
            <div className="max-h-56 overflow-y-auto">
              <BotSwitchList name={skill.name} bots={bots.map(({ id, name }) => ({ id, name, on: assigned.has(id) }))}
                busy={busy !== null || !loaded} onToggle={(id, on) => void assign(id, on)} />
            </div>
          </fieldset>
        )}

        <form
          id="skill-form"
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave) void save();
          }}
        >
          <label className="flex flex-col gap-2.5">
            <span className={labelClass}>{t("connectApps.skill.name")}</span>
            <input onKeyDown={preventImeSubmit} value={name} disabled={readOnly || !loaded} maxLength={64} onChange={(event) => setName(event.target.value)} className={fieldClass} data-skill-field="name" />
            {name.trim() !== "" && !nameOk && <span className="px-2 text-[12px] text-danger">{t("connectApps.skill.nameRule")}</span>}
          </label>
          <label className="flex flex-col gap-2.5">
            <span className={labelClass}>{t("connectApps.skill.description")}</span>
            <input onKeyDown={preventImeSubmit} value={description} disabled={readOnly || !loaded} maxLength={1024} onChange={(event) => setDescription(event.target.value)} className={fieldClass} data-skill-field="description" title={description} />
          </label>
          <div className="flex flex-col gap-2.5" data-skill-field="instructions">
            <span id="skill-instructions-label" className={labelClass}>{t("connectApps.skill.instructions")}</span>
            <MarkdownEditor
              value={instructions}
              disabled={!loaded}
              readOnly={readOnly}
              minHeight={260}
              ariaLabelledBy="skill-instructions-label"
              onChange={setInstructions}
              dataField="skill-instructions"
              toolbarOnFocus
              showCount={false}
              className="rounded-[14px] border-transparent bg-card px-1.5 py-2 text-[14px]"
            />
          </div>
          {/* what each engine gets of a library skill (lot 1b): the prompt index */}
          <p className="px-2 text-[12px] text-ink-secondary" data-skill-engines>
            <span className="text-ink">{t("capabilities.detail.engines")}</span>{t("capabilities.engines.colon")}{enginesLine("skill", { skills: true, indexOnly: true })}
          </p>
          {error && <p role="alert" className="rounded-[12px] bg-danger/10 px-3.5 py-2.5 text-[13px] text-danger">{error}</p>}
        </form>
        {skill && update && <UpdateNote from={update.from} to={update.to} notes={update.notes} />}
        {skill && <DetailsBlock rows={detailRows} busy={busy !== null} />}
          </>
        )}
      </div>
      {!readOnly && tab === "overview" && (
        <div className="flex shrink-0 items-center justify-end gap-3 border-t border-hairline-weak px-4 py-3" data-skill-savebar>
          {saved && !error && !dirty && <span role="status" className="text-[13px] text-success">{t("connectApps.skill.saved")}</span>}
          <button type="submit" form="skill-form" disabled={!canSave} className={cn(PLUGINS.primaryPill, "h-9 px-6 text-[14px] disabled:bg-card disabled:text-ink-tertiary disabled:opacity-100")}>{busy === "save" ? <Loader2 size={14} className="animate-spin" /> : t("connectApps.skill.save")}</button>
        </div>
      )}
    </>
  );
}

/** "Publish": hands the skill out as a SKILL.md, copied or saved as a file
 * (Grok Bot's outlined pill with its menu). */
function PublishMenu({ text, fileName, disabled }: { text: () => string; fileName: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useAnchoredDismiss(open, ref, menuRef, () => setOpen(false));
  const download = () => saveTextFile(fileName, text());
  return (
    <div className="relative" ref={ref}>
      <button type="button" data-skill-publish aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen((value) => !value)} className={cn(PLUGINS.outlinePill, HEADER_ACTION)}>
        <Link2 size={14} aria-hidden="true" /> {copied ? t("connectApps.skill.copied") : t("connectApps.skill.publish")} <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <AnchoredMenu anchor={ref} menuRef={menuRef} role="menu" className={cn(MENU_SURFACE, MENU_FIT_ROW)}>
          <button type="button" role="menuitem" data-skill-publish-copy className={MENU_ROW} onClick={() => { setOpen(false); void copyText(text()).then((result) => setCopied(result === "copied")); }}>
            <Copy aria-hidden="true" />{t("connectApps.skill.copyMd")}
          </button>
          <button type="button" role="menuitem" data-skill-publish-file className={MENU_ROW} onClick={() => { setOpen(false); download(); }}>
            <Download aria-hidden="true" />{t("connectApps.skill.saveMd")}
          </button>
        </AnchoredMenu>
      )}
    </div>
  );
}
