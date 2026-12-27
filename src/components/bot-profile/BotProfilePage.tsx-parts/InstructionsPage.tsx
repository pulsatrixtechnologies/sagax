// Knowledge > Instructions [D-20261128-026]: one page whose pills switch
// Soul, Rules, Docs, Skills and Memory. The editor fills the card; there is
// no Finder tree. Rule sets stay as small pills under the editor with (+).
// Skills keeps its switches and opens the .md. Docs keep create / upload /
// rename / delete. Shared components, Grok Bot look.
import { FilePlus, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";

import { MemoryNotices } from "../../memory-manager/memory-ui";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { formatMemoryBytes, saveMemoryDoc, fetchMemoryDoc, fetchMemoryOverview, deleteMemoryDoc, topicFileName, type MemoryCapacity } from "@/lib/memory";
import {
  RULE_SET_MAX_BYTES,
  RULE_SET_MAX_LINES,
  RULE_SETS_MAX,
  createRuleSet,
  fetchRules,
  saveRuleSetText,
  updateRuleSet,
  type RuleSetWire,
  type RulesListing,
} from "@/lib/rule-sets";
import {
  DOCS_DIR,
  deleteWorkspaceDoc,
  docPathFromName,
  entryName,
  fetchWorkspace,
  fetchWorkspaceDoc,
  renameWorkspaceDoc,
  rulesCount,
  saveWorkspaceDoc,
  type WorkspaceListing,
  type WorkspaceLoad,
} from "@/lib/workspace-files";
import type { Bot, BotSettingsSection } from "@/state/store";
import { BOT_PROFILE_LIMITS } from "../../../../shared/bot-profile";
import { utf8Bytes } from "@/lib/soul";
import { ChatMarkdown } from "../../ChatMarkdown";
import { SoulField } from "../../SoulField";
import { MarkdownEditor } from "../../markdown/MarkdownEditor";
import { discardConfirmRequest, useConfirm } from "../../ConfirmProvider";
import { ConfirmDialog } from "../../ConfirmDialog";
import { PLAIN_CARD, Switch, useSettingsSurface } from "../../SettingsPrimitives";
import { PaneSection } from "../../bot-settings/PaneSection";
import { inputCls } from "../../bot-settings/field";
import { InstructionSkills } from "./InstructionSkills";
import type { SkillRowActions } from "../../bot-settings/SkillsSection.tsx-parts/types";
import { LoadBadge, buttonCls, iconButtonCls, EMPTY_HASH } from "../../bot-settings/WorkspaceFilesSection.tsx-parts/helpers";
import { FolderMenu, type WorkspaceMenuItem } from "../../bot-settings/WorkspaceFilesSection.tsx-parts/menus";
import { RulesCounter } from "../../bot-settings/RulesSection";
import { ruleSetLabel } from "../../bot-settings/RulesSection.tsx-parts/shared";
import type { useManagedSkills } from "../../bot-settings/SkillsSection";
import { MemorySettings, topicTemplate } from "../../bot-settings/MemorySection";
import { MemoryGauge, useMemoryGaugeIds } from "../../bot-settings/MemorySectionParts";
import type { BotPatch } from "../../bot-settings/useBotSettingsDerived";

export type InstructionsPill = "soul" | "rules" | "docs" | "skills" | "memory";

const PILLS: readonly InstructionsPill[] = ["soul", "rules", "docs", "skills", "memory"];

const PILL_LABEL: Record<InstructionsPill, "botProfile.instructions.pill.soul" | "botProfile.instructions.pill.rules" | "botProfile.instructions.pill.docs" | "botProfile.instructions.pill.skills" | "botProfile.instructions.pill.memory"> = {
  soul: "botProfile.instructions.pill.soul",
  rules: "botProfile.instructions.pill.rules",
  docs: "botProfile.instructions.pill.docs",
  skills: "botProfile.instructions.pill.skills",
  memory: "botProfile.instructions.pill.memory",
};

/** Map a deep-link section onto the pill that should open. */
export function instructionsPillForSection(section: BotSettingsSection | null | undefined): InstructionsPill {
  if (section === "rules") return "rules";
  if (section === "skills") return "skills";
  if (section === "memory") return "memory";
  if (section === "files") return "docs";
  if (section === "soul" || section === "summary") return "soul";
  return "soul";
}

function pillClass(active: boolean) {
  return cn(
    "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-[5px] text-[13px] leading-[18px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/70",
    active ? "bg-selected font-medium text-ink" : "text-ink-secondary hover:text-ink",
  );
}

function FileHeader({ file, load, detail }: { file: string; load?: WorkspaceLoad; detail?: string }) {
  return (
    <div data-instructions-file-header="" className="flex flex-wrap items-center gap-2 text-[12px] text-ink-secondary">
      <span className="font-mono text-ink">{file}</span>
      {load && <LoadBadge load={load} detailed />}
      {detail && <><span aria-hidden="true">·</span><span>{detail}</span></>}
    </div>
  );
}

export function InstructionsPage({
  bot,
  active,
  initialPill = "soul",
  memoryEditable = false,
  memory,
  patch,
  folderMenu = [],
  skillsShown = true,
  managed,
  rowActions,
  onOpenSection,
  refreshKey = 0,
}: {
  bot: Bot;
  active: boolean;
  initialPill?: InstructionsPill;
  memoryEditable?: boolean;
  memory?: { enabled: boolean; busy: boolean; onToggle: (enabled: boolean) => void };
  patch: (patch: BotPatch) => void;
  folderMenu?: readonly WorkspaceMenuItem[];
  skillsShown?: boolean;
  managed: ReturnType<typeof useManagedSkills>;
  rowActions: SkillRowActions;
  onOpenSection: (target: BotSettingsSection) => void;
  /** Bumps when Upkeep / undo rewrites memory files so the listing reloads. */
  refreshKey?: number;
}) {
  const plain = useSettingsSurface() === "plain";
  const [pill, setPill] = useState<InstructionsPill>(initialPill);
  useEffect(() => { setPill(initialPill); }, [initialPill, bot.id]);

  const [listing, setListing] = useState<WorkspaceListing | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = () =>
    fetchWorkspace(bot.id).then(
      (next) => { setListing(next); setError(null); },
      (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
    );

  useEffect(() => {
    if (!active) return;
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, bot.id, refreshKey]);

  const toolbar = folderMenu.length > 0 ? (
    <FolderMenu items={[...folderMenu]} buttonClass={cn(iconButtonCls, plain ? "rounded-full p-1.5" : "p-1.5")} />
  ) : null;

  const tabs = (
      <div role="tablist" aria-label={t("persona.group.instructions")} className="flex flex-wrap items-center gap-1" data-instructions-pills="">
        {PILLS.filter((id) => id !== "skills" || skillsShown).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            data-instructions-pill={id}
            aria-selected={pill === id}
            className={pillClass(pill === id)}
            onClick={() => setPill(id)}
          >
            {t(PILL_LABEL[id])}
            {id === "skills" && !managed.loading && !managed.error && (
              <span className="text-ink-secondary tabular-nums">{managed.skills.length}</span>
            )}
          </button>
        ))}
        {toolbar && <span className="ml-auto">{toolbar}</span>}
      </div>
  );
  const body = (
    <div className="flex flex-col gap-3" data-instructions-page="">
      {plain && pill === "memory" ? <div className={cn(PLAIN_CARD, "px-4 py-3")}>{tabs}</div> : tabs}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}

      {pill === "soul" && (
        <SoulPane bot={bot} patch={patch} listing={listing} />
      )}
      {pill === "rules" && (
        <RulesPane bot={bot} active={active && pill === "rules"} listing={listing} />
      )}
      {pill === "docs" && (
        <DocsPane bot={bot} listing={listing} onReload={() => void reload()} />
      )}
      {pill === "skills" && skillsShown && (
        <InstructionSkills bot={bot} managed={managed} actions={rowActions} onAdd={() => onOpenSection("skills")}>
          <FileHeader file="skills/" load="on-demand" />
        </InstructionSkills>
      )}
      {pill === "memory" && (
        <MemoryPane active={active} key={bot.id} bot={bot} listing={listing} memoryEditable={memoryEditable} memory={memory} onReload={() => void reload()} />
      )}
    </div>
  );

  if (plain) {
    return (
      <PaneSection title={t("persona.group.instructions")} help={t("botProfile.instructions.help")} plain data-files-folder="" data-instructions-folder="">
        {pill === "memory" ? body : <div className={PLAIN_CARD} data-settings-surface="">
          <div className="flex flex-col gap-3 px-4 py-3">{body}</div>
        </div>}
      </PaneSection>
    );
  }

  return body;
}

function SoulPane({ bot, patch, listing }: { bot: Bot; patch: (patch: BotPatch) => void; listing: WorkspaceListing | null }) {
  const draft = bot.soul ?? "";
  const bytes = utf8Bytes(draft);
  const limit = listing?.budgets.soul.maxBytes ?? BOT_PROFILE_LIMITS.soul;
  return (
    <div className="flex flex-col gap-2" data-instructions-soul="">
      <FileHeader
        file="SOUL.md"
        load="every-turn"
        detail={t("botProfile.instructions.budgetBytes", { bytes: formatMemoryBytes(bytes), maxBytes: formatMemoryBytes(limit) })}
      />
      <SoulField expandable bot={bot} onPatch={patch} />
    </div>
  );
}

function RulesPane({ bot, active, listing }: { bot: Bot; active: boolean; listing: WorkspaceListing | null }) {
  const [rules, setRules] = useState<RulesListing | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    void fetchRules(bot.id).then(
      (next) => {
        setRules(next);
        setSelected((current) => (current && next.sets.some((set) => set.id === current) ? current : next.sets[0]?.id ?? null));
        setError(null);
      },
      (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
    );
  }, [active, bot.id]);

  const sets = rules?.sets ?? [];
  const budgets = rules?.budgets ?? { set: { maxLines: RULE_SET_MAX_LINES, maxBytes: RULE_SET_MAX_BYTES }, total: { maxLines: 200, maxBytes: 16_000 } };
  const current = sets.find((set) => set.id === selected) ?? null;
  const startText = (set: RuleSetWire) => (set.exists ? set.text : (listing?.rulesTemplate ?? "# Rules\n"));
  const draftOf = (set: RuleSetWire) => drafts[set.id] ?? startText(set);
  const dirtyOf = (set: RuleSetWire) => drafts[set.id] !== undefined && drafts[set.id] !== startText(set);
  const draft = current ? draftOf(current) : "";
  const dirty = current ? dirtyOf(current) : false;
  const starter = current !== null && !current.exists;
  const count = rulesCount(draft, budgets.set.maxLines, budgets.set.maxBytes);
  const dropDraft = (id: string) => setDrafts(({ [id]: _d, ...rest }) => rest);

  const save = async (set: RuleSetWire, expectedHash: string | undefined) => {
    setBusy(true);
    setError(null);
    try {
      const result = await saveRuleSetText(bot.id, set.id, draftOf(set), expectedHash);
      if (!result.ok) {
        setError(t("persona.rules.conflict"));
        return;
      }
      dropDraft(set.id);
      setRules(result.listing);
      setSaved(set.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const addSet = () => {
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    void createRuleSet(bot.id, name).then(
      (next) => {
        setRules(next);
        setSelected(next.sets[next.sets.length - 1]?.id ?? null);
        setAdding(false);
        setNewName("");
        setBusy(false);
      },
      (reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        setBusy(false);
      },
    );
  };

  return (
    <div className="flex flex-col gap-3" data-instructions-rules="">
      <FileHeader
        file={current?.file ?? "RULES.md"}
        load="every-turn"
        detail={t("persona.rules.counter", {
          lines: count.lines,
          maxLines: count.maxLines,
          bytes: formatMemoryBytes(count.bytes),
          maxBytes: formatMemoryBytes(count.maxBytes),
        })}
      />
      {current && (
        <MarkdownEditor
          ariaLabel={t("persona.rules.sets.editorLabel", { name: ruleSetLabel(current), file: current.file })}
          value={draft}
          onChange={(next) => {
            setDrafts((all) => ({ ...all, [current.id]: next }));
            setSaved(null);
          }}
          minHeight={360}
          fillModal
          dataField="rules"
          placeholder={t("persona.rules.placeholder")}
          invalid={count.over}
          footer={<RulesCounter text={draft} maxLines={budgets.set.maxLines} maxBytes={budgets.set.maxBytes} />}
        />
      )}
      <div className="flex flex-wrap items-center gap-1.5" data-instructions-rule-sets="">
        <span className="text-[12px] text-ink-secondary">{t("botProfile.instructions.sets")}</span>
        {sets.map((set) => {
          const activeSet = set.id === selected;
          const label = ruleSetLabel(set);
          return (
            <button
              key={set.id}
              type="button"
              data-instructions-rule-set={set.id}
              aria-pressed={activeSet}
              className={pillClass(activeSet)}
              onClick={() => { setSelected(set.id); setSaved(null); }}
            >
              {label}{dirtyOf(set) ? " *" : ""}{!set.enabled ? ` (${t("persona.rules.sets.off")})` : ""}
            </button>
          );
        })}
        {adding ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(event) => { event.preventDefault(); addSet(); }}
          >
            <input
              autoFocus
              className={cn(inputCls, "h-8 max-w-[160px] py-1")}
              aria-label={t("persona.rules.sets.newName")}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Escape") setAdding(false); }}
            />
            <button type="submit" className={buttonCls} disabled={busy || !newName.trim()}>{t("common.add")}</button>
          </form>
        ) : (
          <button
            type="button"
            data-instructions-rule-add=""
            className={pillClass(false)}
            disabled={busy || sets.length >= (rules?.maxSets ?? RULE_SETS_MAX)}
            onClick={() => setAdding(true)}
            aria-label={t("persona.rules.sets.add")}
          >
            <Plus size={13} aria-hidden="true" />
          </button>
        )}
        <span className="ml-auto flex items-center gap-2">
          <button
            type="button"
            data-rules-save=""
            className={buttonCls}
            disabled={busy || !current || (!dirty && !starter)}
            onClick={() => current && void save(current, current.hash)}
          >
            {busy ? t("persona.rules.saving") : t("persona.rules.save")}
          </button>
          {dirty && current && (
            <button
              type="button"
              className={buttonCls}
              disabled={busy}
              onClick={() => dropDraft(current.id)}
            >
              {t("persona.rules.discard")}
            </button>
          )}
          {saved === current?.id && !dirty && <span className="text-[12px] text-ink-secondary">{t("persona.rules.saved")}</span>}
        </span>
      </div>
      {current && (
        <div className="flex items-center gap-2">
          <Switch
            checked={current.enabled}
            aria-label={t("persona.rules.sets.toggle", { name: ruleSetLabel(current) })}
            disabled={busy}
            onClick={() => void updateRuleSet(bot.id, current.id, { enabled: !current.enabled }).then(setRules)}
          />
          <span className="text-[12px] text-ink-secondary">{t("persona.rules.sets.toggle", { name: ruleSetLabel(current) })}</span>
        </div>
      )}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
    </div>
  );
}

function DocsPane({ bot, listing, onReload }: {
  bot: Bot;
  listing: WorkspaceListing | null;
  onReload: () => void;
}) {
  const confirm = useConfirm();
  const docs = useMemo(
    () => (listing?.entries ?? []).filter((entry) => entry.kind === "file" && entry.path.startsWith(`${DOCS_DIR}/`) && entry.path.split("/").length === 2),
    [listing],
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState<{ path: string; text: string; hash: string; dirty: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<{ path: string; value: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!selected && docs[0]) setSelected(docs[0].path);
  }, [docs, selected]);

  const openDoc = async (path: string) => {
    if (open?.dirty && !(await confirm(discardConfirmRequest(t("persona.files.dropDraft"))))) return;
    setBusy(true);
    setError(null);
    try {
      const doc = await fetchWorkspaceDoc(bot.id, path);
      setSelected(path);
      setOpen({ path, text: doc.text, hash: doc.hash, dirty: false });
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (selected && (!open || open.path !== selected)) void openDoc(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const save = () => {
    if (!open) return;
    setBusy(true);
    void saveWorkspaceDoc(bot.id, open.path, open.text, open.hash).then(
      (result) => {
        if (!result.ok) {
          setError(t("persona.rules.conflict"));
          setBusy(false);
          return;
        }
        setOpen({ path: open.path, text: result.doc.text, hash: result.doc.hash, dirty: false });
        setBusy(false);
        onReload();
      },
      (reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        setBusy(false);
      },
    );
  };

  const create = () => {
    const path = docPathFromName(newName);
    if (!path) {
      setError(t("persona.files.badName"));
      return;
    }
    setBusy(true);
    void saveWorkspaceDoc(bot.id, path, `# ${newName.trim().replace(/\.md$/i, "")}\n`, EMPTY_HASH).then(
      (result) => {
        if (!result.ok) {
          setError(t("persona.files.exists", { path }));
          setBusy(false);
          return;
        }
        setCreating(false);
        setNewName("");
        setSelected(path);
        setOpen({ path, text: result.doc.text, hash: result.doc.hash, dirty: false });
        setBusy(false);
        onReload();
      },
      (reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        setBusy(false);
      },
    );
  };

  const onUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/\.(md|markdown)$/i.test(file.name)) {
      setError(t("persona.files.badName"));
      return;
    }
    void file.text().then((text) => {
      const path = docPathFromName(file.name.replace(/\.markdown$/i, ".md"));
      if (!path) {
        setError(t("persona.files.badName"));
        return;
      }
      setBusy(true);
      void saveWorkspaceDoc(bot.id, path, text, EMPTY_HASH).then(
        (result) => {
          if (!result.ok) {
            setError(t("persona.files.exists", { path }));
            setBusy(false);
            return;
          }
          setSelected(path);
          setOpen({ path, text: result.doc.text, hash: result.doc.hash, dirty: false });
          setBusy(false);
          onReload();
        },
        (reason: unknown) => {
          setError(reason instanceof Error ? reason.message : String(reason));
          setBusy(false);
        },
      );
    });
  };

  const entry = docs.find((doc) => doc.path === open?.path) ?? docs.find((doc) => doc.path === selected) ?? null;
  const budget = entry?.budget;

  return (
    <div className="flex flex-col gap-3" data-instructions-docs="">
      <FileHeader
        file={open?.path ?? entry?.path ?? `${DOCS_DIR}/`}
        load={entry?.load ?? "on-demand"}
        detail={budget
          ? t("persona.files.budgetLines", { lines: budget.lines, maxLines: budget.maxLines ?? budget.lines, bytes: formatMemoryBytes(budget.bytes), maxBytes: formatMemoryBytes(budget.maxBytes) })
          : entry ? formatMemoryBytes(entry.bytes) : t("persona.files.load.onDemand")}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={cn(buttonCls, "inline-flex items-center gap-1.5")} disabled={busy} data-files-new-menu="" onClick={() => setCreating(true)}>
          <FilePlus size={14} aria-hidden="true" />
          {t("persona.files.newMenu")}
        </button>
        <button type="button" className={cn(buttonCls, "inline-flex items-center gap-1.5")} disabled={busy} data-files-upload="" onClick={() => uploadRef.current?.click()}>
          <Upload size={14} aria-hidden="true" />
          {t("persona.files.upload")}
        </button>
        <input ref={uploadRef} type="file" accept=".md,.markdown,text/markdown" hidden onChange={onUpload} />
      </div>
      {creating && (
        <div className="flex flex-wrap items-center gap-2" data-files-create="doc">
          <input
            autoFocus
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && newName.trim()) { event.preventDefault(); create(); }
              if (event.key === "Escape") setCreating(false);
            }}
            placeholder={t("persona.files.newFilePlaceholder")}
            aria-label={t("persona.files.newFileLabel")}
            className={cn(inputCls, "min-w-0 max-w-[240px] flex-1")}
            data-files-new-name=""
          />
          <button type="button" className={buttonCls} disabled={busy || !newName.trim()} onClick={create} data-files-new="">{t("persona.files.create")}</button>
          <button type="button" className={buttonCls} onClick={() => setCreating(false)}>{t("common.cancel")}</button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5" data-instructions-doc-list="">
        {docs.map((doc) => (
          <span key={doc.path} className="inline-flex items-center gap-0.5">
            {renaming?.path === doc.path ? (
              <input
                autoFocus
                value={renaming.value}
                onChange={(event) => setRenaming({ path: doc.path, value: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    const target = docPathFromName(renaming.value);
                    if (!target) return;
                    void renameWorkspaceDoc(bot.id, doc.path, target).then(() => {
                      setRenaming(null);
                      setSelected(target);
                      if (open?.path === doc.path) setOpen({ ...open, path: target });
                      onReload();
                    });
                  }
                  if (event.key === "Escape") setRenaming(null);
                }}
                aria-label={t("persona.files.renameLabel")}
                className={cn(inputCls, "h-8 max-w-[140px] py-1")}
              />
            ) : (
              <button
                type="button"
                data-instructions-doc={doc.path}
                aria-pressed={doc.path === selected}
                className={pillClass(doc.path === selected)}
                onClick={() => setSelected(doc.path)}
              >
                {entryName(doc.path)}
              </button>
            )}
            <button type="button" className={iconButtonCls} aria-label={t("persona.files.rename", { name: entryName(doc.path) })} onClick={() => setRenaming({ path: doc.path, value: entryName(doc.path).replace(/\.md$/, "") })}>
              <Pencil size={12} aria-hidden="true" />
            </button>
            <button type="button" className={iconButtonCls} aria-label={t("persona.files.delete", { name: entryName(doc.path) })} onClick={() => setRemoving(doc.path)}>
              <Trash2 size={12} aria-hidden="true" />
            </button>
          </span>
        ))}
        {docs.length === 0 && <span className="text-[12px] text-ink-secondary">{t("persona.files.empty")}</span>}
      </div>
      {open && (
        <>
          <MarkdownEditor
            ariaLabel={open.path}
            value={open.text}
            onChange={(text) => setOpen({ ...open, text, dirty: true })}
            minHeight={360}
            fillModal
            dataField={`workspace-file:${open.path}`}
          />
          <div className="flex items-center justify-end gap-2">
            <button type="button" className={buttonCls} disabled={busy || !open.dirty} onClick={save} data-file-save="" data-rules-save="">
              {t("persona.rules.save")}
            </button>
            {open.dirty && (
              <button type="button" className={buttonCls} disabled={busy} onClick={() => { setOpen(null); setSelected(null); }}>
                {t("persona.rules.discard")}
              </button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      <ConfirmDialog
        open={removing !== null}
        title={t("persona.files.delete", { name: removing ? entryName(removing) : "" })}
        body={removing ? t("persona.files.confirmDelete", { path: removing }) : ""}
        confirmLabel={t("common.delete")}
        tone="danger"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const path = removing;
          setRemoving(null);
          if (!path) return;
          void deleteWorkspaceDoc(bot.id, path).then(() => {
            if (open?.path === path) setOpen(null);
            if (selected === path) setSelected(null);
            onReload();
          });
        }}
      />
    </div>
  );
}

type DeletedNote = { path: string; text: string };

function MemoryUndo({ note, botId, remove, reload, onError }: {
  note: DeletedNote;
  botId: string;
  remove: (note: DeletedNote, returnFocus: boolean) => void;
  onError: (message: string) => void;
  reload: () => void;
}) {
  const notice = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const dismiss = useCallback(() => remove(note, !!notice.current?.contains(document.activeElement)), [remove, note]);
  useEffect(() => {
    notice.current?.scrollIntoView({ block: "nearest" });
    const timer = window.setTimeout(dismiss, 8000);
    return () => window.clearTimeout(timer);
  }, [dismiss]);

  async function undo(): Promise<void | false> {
    setFailed(false);
    setSaving(true);
    try {
      const result = await saveMemoryDoc(botId, note.path, note.text, EMPTY_HASH);
      if (!result.ok) onError(t("persona.files.exists", { path: note.path }));
      reload();
    } catch {
      setSaving(false);
      setFailed(true);
      return false;
    }
  }

  return (
    <div ref={notice} role="status" className="scroll-my-3">
      <MemoryNotices
        error={failed ? t("botPanel.memory.restoreFailed") : null}
        notice={{ text: t("botPanel.memory.fileDeleted", { name: entryName(note.path) }), undo, saving, focusUndo: true }}
        onDismiss={dismiss}
      />
    </div>
  );
}

function dailyMemoryDate(path: string) {
  return /^memory\/(?:log|dreams)\/(\d{4}-\d{2}-\d{2})\.md$/.exec(path)?.[1] ?? "";
}

function MemoryPane({ bot, active, listing, memoryEditable, memory, onReload }: {
  active: boolean;
  bot: Bot;
  listing: WorkspaceListing | null;
  memoryEditable: boolean;
  memory?: { enabled: boolean; busy: boolean; onToggle: (enabled: boolean) => void };
  onReload: () => void;
}) {
  const topics = useMemo(
    () => (listing?.entries ?? [])
      .filter((entry) => entry.kind === "file" && entry.path.startsWith("memory/") && entry.path.endsWith(".md"))
      .sort((a, b) => {
        const left = dailyMemoryDate(a.path);
        const right = dailyMemoryDate(b.path);
        if (!left) return right ? -1 : 0;
        if (!right) return 1;
        return right.localeCompare(left);
      }),
    [listing],
  );
  const [path, setPath] = useState("MEMORY.md");
  const [deleted, setDeleted] = useState<DeletedNote[]>([]);
  const selectedTopic = useRef<HTMLButtonElement>(null);
  const mainFile = useRef<HTMLButtonElement>(null);
  const remove = useCallback((note: DeletedNote, returnFocus: boolean) => {
    if (returnFocus) mainFile.current?.focus();
    setDeleted((items) => items.filter((item) => item !== note));
  }, []);
  const [open, setOpen] = useState<{ path: string; text: string; savedText: string; hash: string; dirty: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");

  const load = (target: string, message?: string) => {
    setError(null);
    setBusy(true);
    void fetchMemoryDoc(bot.id, target).then(
      (doc) => {
        setPath(target);
        setError(message ?? null);
        setOpen({ path: target, text: doc.text, savedText: doc.text, hash: doc.hash, dirty: false });
        setBusy(false);
      },
      (reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        setBusy(false);
      },
    );
  };

  useEffect(() => {
    if (memoryEditable) load("MEMORY.md");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.id, memoryEditable]);

  // MEMORY.md as the server measures it: undefined until read, null when the
  // read failed. Read again when the bot finishes a turn or upkeep rewrote it.
  const [capacity, setCapacity] = useState<MemoryCapacity | null>();
  useEffect(() => {
    if (!memoryEditable) return;
    let live = true;
    void fetchMemoryOverview(bot.id).then(
      (overview) => { if (live) setCapacity(overview.index ?? null); },
      () => { if (live) setCapacity(null); },
    );
    return () => { live = false; };
  }, [bot.id, bot.busy, memoryEditable, path, listing]);
  const gauge = memoryEditable && path === "MEMORY.md" ? capacity : undefined;
  const metersShown = useMemoryGaugeIds().includes("memory:meters");
  // The meters already give these numbers, unless the editor holds an unsaved text.
  const counted = !gauge || !metersShown || open?.dirty;

  const plain = useSettingsSurface();
  const entry = listing?.entries.find((item) => item.path === path);
  const budget = path === "MEMORY.md" ? entry?.budget ?? listing?.budgets.memory : undefined;
  const lines = open && budget ? rulesCount(open.text, budget.maxLines ?? 200, budget.maxBytes) : null;

  return (
    <div className="flex flex-col gap-3" data-instructions-memory="">
      {memory && <MemorySettings bot={bot} active={active} onToggle={memory.onToggle} />}
      <div className={cn("flex flex-col gap-3", plain === "plain" && [PLAIN_CARD, "px-4 py-3"])}>
      <FileHeader
        file={path}
        load={entry?.load}
        detail={lines && counted
          ? t("persona.rules.counter", { lines: lines.lines, maxLines: lines.maxLines, bytes: formatMemoryBytes(lines.bytes), maxBytes: formatMemoryBytes(lines.maxBytes) })
          : undefined}
      />
      {gauge !== undefined && <MemoryGauge index={gauge} />}
      <div className="flex flex-wrap items-center gap-1.5">
        <button ref={mainFile} type="button" data-instructions-doc="MEMORY.md" aria-pressed={path === "MEMORY.md"} className={pillClass(path === "MEMORY.md")} onClick={() => load("MEMORY.md")}>
          MEMORY.md
        </button>
        {topics.map((topic) => (
          <button
            key={topic.path}
            type="button"
            ref={path === topic.path ? selectedTopic : undefined}
            data-instructions-doc={topic.path}
            aria-pressed={path === topic.path}
            className={pillClass(path === topic.path)}
            onClick={() => load(topic.path)}
          >
            {topic.path === "memory/MEMORY.md" ? "./MEMORY.md" : topic.path.slice("memory/".length)}
          </button>
        ))}
        {memoryEditable && (
          <button type="button" className={pillClass(false)} data-files-new-menu="" onClick={() => setCreating(true)}>
            <Plus size={13} aria-hidden="true" />
          </button>
        )}
      </div>
      {memoryEditable && deleted.map((note) => (
        <MemoryUndo key={note.path} botId={bot.id} note={note} reload={onReload}
          remove={remove} onError={setError} />
      ))}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      {creating && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            autoFocus
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder={t("botPanel.memory.topicPlaceholder")}
            aria-label={t("botPanel.memory.topicAria")}
            className={cn(inputCls, "min-w-0 max-w-[240px] flex-1")}
          />
          <button
            type="button"
            className={buttonCls}
            disabled={busy || !newName.trim()}
            onClick={() => {
              const file = topicFileName(newName);
              if (!file) {
                setError(t("botPanel.memory.badTopic"));
                return;
              }
              const target = `memory/${file}`;
              setBusy(true);
              void saveMemoryDoc(bot.id, target, topicTemplate(file), EMPTY_HASH).then(
                (result) => {
                  if (!result.ok) {
                    setError(t("persona.files.exists", { path: target }));
                    setBusy(false);
                    return;
                  }
                  setCreating(false);
                  setNewName("");
                  setPath(target);
                  setOpen({ path: target, text: result.doc.text, savedText: result.doc.text, hash: result.doc.hash, dirty: false });
                  setBusy(false);
                  onReload();
                },
                (reason: unknown) => {
                  setError(reason instanceof Error ? reason.message : String(reason));
                  setBusy(false);
                },
              );
            }}
          >
            {t("persona.files.create")}
          </button>
          <button type="button" className={buttonCls} onClick={() => setCreating(false)}>{t("common.cancel")}</button>
        </div>
      )}
      {/* The editor never waits for the memory overview: while the reading is
       * pending (or never answers) the person can already write and save. */}
      {open && memoryEditable && (entry?.editable === false ? (
        <div className="text-[14px] leading-6 text-ink">
          <ChatMarkdown text={open.text} inert />
        </div>
      ) : (
        <>
          <MarkdownEditor
            ariaLabel={open.path}
            value={open.text}
            onChange={(text) => setOpen({ ...open, text, dirty: true })}
            minHeight={280}
            fillModal
            dataField={`memory:${open.path}`}
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              className={buttonCls}
              disabled={busy || !open.dirty}
              data-rules-save=""
              onClick={() => {
                setBusy(true);
                void saveMemoryDoc(bot.id, open.path, open.text, open.hash).then(
                  (result) => {
                    if (!result.ok) {
                      setError(t("persona.rules.conflict"));
                      setBusy(false);
                      return;
                    }
                    setOpen({ path: open.path, text: result.doc.text, savedText: result.doc.text, hash: result.doc.hash, dirty: false });
                    setBusy(false);
                    onReload();
                  },
                  (reason: unknown) => {
                    setError(reason instanceof Error ? reason.message : String(reason));
                    setBusy(false);
                  },
                );
              }}
            >
              {t("persona.rules.save")}
            </button>
            {open.dirty && (
              <button type="button" className={buttonCls} disabled={busy} onClick={() => load(open.path)}>
                {t("persona.rules.discard")}
              </button>
            )}
            {open.path.startsWith("memory/") && (
              <button
                type="button"
                className={cn(buttonCls, "text-danger")}
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  setError(null);
                  const note = { path: open.path, text: open.savedText };
                  void deleteMemoryDoc(bot.id, open.path, open.hash).then(() => {
                    setDeleted((items) => [...items.filter((item) => item.path !== note.path), note]);
                    setOpen(null);
                    setPath("MEMORY.md");
                    load("MEMORY.md");
                    onReload();
                  }, (reason: unknown) => {
                    selectedTopic.current?.focus();
                    if (reason instanceof Error && "status" in reason && reason.status === 409) {
                      load(open.path, t("botPanel.memory.deleteConflict"));
                      return;
                    }
                    setBusy(false);
                    setError(reason instanceof Error ? reason.message : String(reason));
                  });
                }}
              >
                {t("common.delete")}
              </button>
            )}
          </div>
        </>
      ))}
      </div>
    </div>
  );
}
