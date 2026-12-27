// Skills: durable behavior the bot learned or imported, so the user needs a
// normal way to inspect, disable, and remove it after the one-time approval
// card is gone. Moved from SettingsPanel.tsx's LearnedSkillsCard (79-295),
// its nested review dialog raised from z-[80] to z-[90] to float above this
// dialog's own z-50, plus: an Import from GitHub row, a static "when it's
// used" line on every row (learned skills have no triggers to show), and a
// click-through skill editor (MarkdownEditor, same as MEMORY.md / RULES.md).
import { preventImeSubmit } from "@/lib/ime-composing";
import { useConfirm } from "@/components/ConfirmProvider";
import { t } from "@/lib/i18n";
import { skillImportLines } from "@/lib/skill-import";
import { SkillBlocks } from "./SkillBlocks";
import type { OrphanSkillSummary, SkillImportSummary } from "../../../shared/skill-import";
import { useEffect, useRef, useState } from "react";
import { BookOpen, FolderOpen, GraduationCap, Library, Link, SquareSlash, Upload } from "lucide-react";

import { type Bot } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { useBotEditor } from "./BotEditorContext";
import { skillAuthoringEnabled, skillsLibraryEnabled } from "@/lib/feature-flags";
import { viewerBotsReadOnly } from "@/lib/viewer";
import { DescribedRow, PILL, PLAIN_CARD, PLAIN_FIELD, PillSelect, Switch, SwitchRow, useSettingsSurface } from "../SettingsPrimitives";
import { cn } from "@/lib/cn";
import { PaneEmpty, PaneSection } from "./PaneSection";
import { OrgSkillsCard } from "./OrgSkillsCard";
import { ExtensionDrop, ExtensionPendingRow } from "./ExtensionDrop";
import { SkillUpload } from "./SkillUpload";
import { WriteCommandCard } from "./WriteCommandCard";
import type { ManagedSkill } from "./SkillsSection.tsx-parts/types";
import { renderPlainSkillRow } from "./SkillsSection.tsx-parts/plainParts";
import { AddMenu, type AddMenuItem } from "../bot-profile/BotProfilePage.tsx-parts/AddMenu";
import { renderClassicSkillRow, renderClassicTop } from "./SkillsSection.tsx-parts/classicParts";
import { useSkillRows } from "./SkillsSection.tsx-parts/useSkillRows";
import { SkillFilter } from "./SkillsSection.tsx-parts/SkillFilter";
import { filterPool, poolKey, poolLabel } from "./SkillsSection.tsx-parts/pool";
import { ShowMoreFold } from "../ShowMoreFold";

export { SkillReviewDialog } from "./SkillsSection.tsx-parts/reviewDialog";

/** The profile's Skills card: rows shown before "Show N more" (#4104). */
export const SKILLS_SHOWN = 4;

/** A skill that needs the person (blocked, changed after its review, any
 * warning to read) or that was just added: never behind the fold (#4104). */
export const skillStaysInView = (skill: ManagedSkill, added: ReadonlySet<string>) =>
  skill.warnings.length > 0 || added.has(skill.name);

export type { ManagedSkill };
/** Library entries this bot has not been assigned yet (flag on only). */
interface LibraryPoolSkill {
  personal?: boolean;
  name: string;
  description: string;
}

interface StagedSkillSummary {
  id: string;
  name: string;
  gist: string;
  action?: "create" | "update";
  sha256?: string;
  /** #3400: the open card in the chat this learning is decided on */
  card?: { threadId: string; requestId: string; messageId: string };
}

/** The bot's installed skills and the on/off switch the Skills section and
 * the Simple bot panel share: switching a skill off writes at once; switching
 * one on fetches its integrity-checked text and waits for an explicit review
 * (`reviewing` + `enableReviewed`) before it can reach the bot's prompt. */
export function useManagedSkills(bot: Bot, libraryOn = true) {
  const confirm = useConfirm();
  const { request: api } = useBotEditor();
  const [recovery, setRecovery] = useState<{ botId: string; folders: OrphanSkillSummary[] }>();
  const orphans = recovery?.botId === bot.id ? recovery.folders : [];
  const [skills, setSkills] = useState<ManagedSkill[]>([]);
  const [assignedSkills, setAssignedSkills] = useState<string[]>([]);
  const [remaining, setRemaining] = useState<number>();
  const [libraryPool, setLibraryPool] = useState<LibraryPoolSkill[]>([]);
  const [addFromLibrary, setAddFromLibrary] = useState("");
  const [staged, setStaged] = useState<StagedSkillSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [reviewing, setReviewing] = useState<{ skill: ManagedSkill; text: string } | null>(null);
  // One assignment change at a time: each one reads the server's list first.
  const assignmentBusy = useRef(false);

  const refresh = async (cancelled?: () => boolean) => {
    try {
      // The places left when the library is off, and the open conversation's use counts.
      const query = [libraryOn ? "" : "overview=1", bot.threadId ? `threadId=${encodeURIComponent(bot.threadId)}` : ""].filter(Boolean).join("&");
      const result = (await api(`/api/bots/${bot.id}/skills${query && `?${query}`}`)) as {
        remaining?: number;
        orphans?: OrphanSkillSummary[];
        skills?: ManagedSkill[];
        staged?: StagedSkillSummary[];
        library?: LibraryPoolSkill[];
        assignedSkills?: string[];
      };
      if (cancelled?.()) return;
      setRemaining(result.remaining);
      setRecovery({ botId: bot.id, folders: result.orphans ?? [] });
      setSkills(result.skills ?? []);
      setStaged(result.staged ?? []);
      setLibraryPool(result.library ?? []);
      setAssignedSkills(result.assignedSkills ?? []);
      setAddFromLibrary("");
      setError("");
    } catch (cause) {
      if (!cancelled?.()) setError(cause instanceof Error ? cause.message : t("botPanel.skills.loadError"));
    } finally {
      if (!cancelled?.()) setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setReviewing(null);
    void refresh(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [bot.id, bot.threadId]);

  const putAssignments = async (name: string, remove = false) => {
    const listing = (await api(`/api/bots/${bot.id}/skills`)) as { assignedSkills?: string[] };
    const current = listing.assignedSkills ?? assignedSkills;
    const next = remove ? current.filter((skill) => skill !== name) : [...new Set([...current, name])];
    await api(`/api/bots/${bot.id}/skills-library`, {
      method: "PUT",
      body: JSON.stringify({ skills: next }),
    });
    await refresh();
  };

  const addToBot = async (pick?: string) => {
    const name = (pick ?? addFromLibrary).trim();
    if (!name || assignmentBusy.current) return;
    assignmentBusy.current = true;
    setWorking(name);
    setError("");
    try {
      if (name.startsWith("me:")) {
        await api(`/api/bots/${bot.id}/skills/${encodeURIComponent(name.slice(3))}`, {
          method: "PATCH", body: JSON.stringify({ personalLink: "attach" }),
        });
        await refresh();
      } else await putAssignments(name);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("botPanel.skills.assignError"));
    } finally {
      assignmentBusy.current = false;
      setWorking("");
    }
  };

  const skillTextPath = (skill: ManagedSkill) => {
    if (skill.origin === "library") return `/api/skills-library/${encodeURIComponent(skill.name)}`;
    if (skill.origin === "me") return `/api/me/skills-library/${encodeURIComponent(skill.name)}`;
    return `/api/bots/${bot.id}/skills/${encodeURIComponent(skill.name)}`;
  };

  const toggle = async (skill: ManagedSkill) => {
    setWorking(skill.name);
    setError("");
    try {
      if (skill.origin === "native") {
        await api(`/api/bots/${bot.id}/skills/${encodeURIComponent(skill.name)}`, {
          method: "PATCH",
          body: JSON.stringify({ enabled: !skill.enabled }),
        });
        await refresh();
        return;
      }
      if ((skill.origin === "library" || skill.origin === "me") && skill.enabled) {
        // Shared skills share one review state across every bot that links
        // to them; disabling is immediate, enabling still requires review.
        await api(skillTextPath(skill), {
          method: "PATCH",
          body: JSON.stringify({ enabled: !skill.enabled }),
        });
        await refresh();
        return;
      }
      if (!skill.enabled) {
        // A disabled import has not necessarily been reviewed. Fetch the
        // integrity-checked bytes and require one explicit review step before
        // they can reach the bot's prompt or native skill discovery.
        const result = (await api(skillTextPath(skill))) as { text?: string };
        if (!result.text) throw new Error(t("botPanel.skills.unavailable"));
        setReviewing({ skill, text: result.text });
        return;
      }
      await api(`/api/bots/${bot.id}/skills/${encodeURIComponent(skill.name)}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: false }),
      });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("botPanel.skills.updateError"));
    } finally {
      setWorking("");
    }
  };

  const enableReviewed = async () => {
    if (!reviewing) return;
    const { skill } = reviewing;
    setWorking(skill.name);
    setError("");
    try {
      await api(skillTextPath(skill), {
        method: "PATCH",
        body: JSON.stringify({ enabled: true }),
      });
      setReviewing(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("botPanel.skills.enableError"));
    } finally {
      setWorking("");
    }
  };

  const share = async (skill: ManagedSkill, scope: "me" | "organization") => {
    if (assignmentBusy.current) return;
    assignmentBusy.current = true;
    setWorking(skill.name);
    setError("");
    try {
      await api(`/api/bots/${bot.id}/skills/${encodeURIComponent(skill.name)}/share`, {
        method: "POST",
        body: JSON.stringify({ scope }),
      });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("botPanel.skills.shareError"));
    } finally {
      assignmentBusy.current = false;
      setWorking("");
    }
  };

  const unshare = async (skill: ManagedSkill) => {
    if (assignmentBusy.current || (skill.origin !== "me" && skill.origin !== "library")) return;
    if (!(await confirm({
      title: t("botPanel.skills.unshareConfirm", { name: skill.name }),
      confirmLabel: t("botPanel.skills.unshare"),
      tone: "danger",
    }))) return;
    assignmentBusy.current = true;
    setWorking(skill.name);
    setError("");
    try {
      await api(`/api/bots/${bot.id}/skills/${encodeURIComponent(skill.name)}/unshare`, {
        method: "POST",
        body: JSON.stringify({ scope: skill.origin === "me" ? "me" : "organization" }),
      });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("botPanel.skills.unshareError"));
    } finally {
      assignmentBusy.current = false;
      setWorking("");
    }
  };

  // #3400: a learning decided in the Knowledge tab answers its card in the
  // chat (the same card, so the chat shows it settled), and the server
  // leaves one quiet line there.
  const [deciding, setDeciding] = useState("");
  const [decideError, setDecideError] = useState("");
  const decideStaged = async (entry: StagedSkillSummary, behavior: "allow" | "deny") => {
    if (!entry.card || deciding) return;
    setDeciding(entry.id);
    setDecideError("");
    try {
      await api(`/api/threads/${encodeURIComponent(entry.card.threadId)}/respond`, {
        method: "POST",
        body: JSON.stringify({
          requestId: entry.card.requestId,
          behavior,
          ...(behavior === "allow" && entry.sha256 ? { reviewedSha256: entry.sha256 } : {}),
          via: "profile",
        }),
      });
      await refresh();
    } catch (cause) {
      setDecideError(cause instanceof Error ? cause.message : t("botProfile.review.error"));
      await refresh();
    } finally {
      setDeciding("");
    }
  };

  return {
    orphans, skills, staged, loading, working, setWorking, error, setError, reviewing, setReviewing, refresh, toggle, enableReviewed,
    share, unshare, deciding, decideError, decideStaged, assignedSkills,
    // the shared skills library (features.skillsLibrary): what this bot can still add, and assignment changes
    remaining, libraryPool, addFromLibrary, setAddFromLibrary, assignmentBusy, putAssignments, addToBot,
  };
}

export function SkillsSection({ bot, focus }: {
  bot: Bot;
  /** "command": the Write a command field takes the focus once drawn (the bot
   * page's folder "..." > Write a command opens the Skills card there, M-20261119-081) */
  focus?: "command";
}) {
  const { request: api } = useBotEditor();
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const featureEnabled = skillAuthoringEnabled(state.config);
  const libraryOn = skillsLibraryEnabled(state.config);
  // A read-only person is capped at use, so a skill change is 403. The list
  // stays. Team or section manage is not on the viewer, so those writes stay
  // visible and the server still refuses a person who lacks them.
  const skillWrites = !viewerBotsReadOnly(state.config);
  const managed = useManagedSkills(bot, libraryOn);
  const {
    skills, staged, loading, working, error, setError, refresh, assignedSkills,
    libraryPool, addFromLibrary, setAddFromLibrary, addToBot,
  } = managed;
  // No entry-point note here: this card also mounts as a tab (the profile
  // page's, the bot being created's). The screens that open it note it
  // themselves (BotSettingsDialog's section, the profile's knowledge modal).
  const pickFiles = useRef<((folder?: boolean) => void) | null>(null);
  const tailRef = useRef<HTMLDivElement>(null);
  // "+ Add" > From the library or Import from a link unfolds its rows in the card
  const [adding, setAdding] = useState<"library" | "import" | null>(null);
  const [source, setSource] = useState("");
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const plain = useSettingsSurface() === "plain";
  // the rows' actions and the pages they open (the open skill, the review before Turn on): shared with the bot page's folder
  const { rowActions, overlays } = useSkillRows(bot, managed, { plain });

  // After the modal around it (BotPageModal) has taken the focus, so its
  // Escape still returns it to the button that opened it.
  useEffect(() => {
    if (focus !== "command") return;
    const frame = requestAnimationFrame(() => {
      const field = tailRef.current?.querySelector<HTMLElement>("[data-write-command] input");
      field?.scrollIntoView?.({ block: "center" });
      field?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focus]);

  // #4104: the skills that appear after the first load (added from the
  // library, uploaded, written, imported) stay above the fold.
  const seenSkills = useRef<Set<string> | null>(null);
  const [addedSkills, setAddedSkills] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    seenSkills.current = null;
    setAddedSkills(new Set());
  }, [bot.id]);

  useEffect(() => {
    if (loading) return;
    const names = skills.map((skill) => skill.name);
    const seen = seenSkills.current;
    seenSkills.current = new Set(names);
    // the first list (or the first after an empty or failed load) is the bot's own
    if (!seen || seen.size === 0) return;
    const fresh = names.filter((name) => !seen.has(name));
    if (fresh.length > 0) setAddedSkills((prev) => new Set([...prev, ...fresh]));
  }, [skills, loading]);

  // Learn from use (#2610): the bot revises a skill after a failure or a
  // correction and proposes a new one after a long task. The bot's own switch,
  // on unless turned off; shown only while bots may write skills at all.
  const learningOn = bot.skillLearning !== false;
  const setLearning = (skillLearning: boolean) => dispatch({ type: "updateBot", botId: bot.id, patch: { skillLearning } });
  const learning = featureEnabled ? (
    plain ? (
      // #4148: the page's switch row (the Settings card's DescribedRow),
      // its glyph, its help mark; a person who may not change it reads
      // its state instead of a switch that cannot work.
      <DescribedRow
        rowId="skillLearning"
        icon={<GraduationCap strokeWidth={1.5} />}
        label={t("botPanel.skills.learning")}
        help={t("botPanel.skills.learningHelp") + " " + t("botPanel.skills.lessonPrivacy")}
        description={skillWrites ? undefined : t(learningOn ? "settings.card.on" : "settings.card.off")}
      >
        {skillWrites ? (
          <Switch checked={learningOn} aria-label={t("botPanel.skills.learning")} onClick={() => setLearning(!learningOn)} />
        ) : null}
      </DescribedRow>
    ) : (
      <SwitchRow
        label={t("botPanel.skills.learning")}
        help={t("botPanel.skills.learningHelp") + " " + t("botPanel.skills.lessonPrivacy")}
        checked={learningOn}
        disabled={!skillWrites}
        onChange={setLearning}
      />
    )
  ) : null;

  const importSkill = async () => {
    const trimmed = source.trim();
    if (!trimmed) return;
    setImporting(true);
    setError("");
    setImportMessage("");
    try {
      const result = (await api(`/api/bots/${bot.id}/skills`, {
        method: "POST",
        body: JSON.stringify({ source: trimmed }),
      })) as { imported?: SkillImportSummary[] };
      setImportMessage([...skillImportLines(result.imported ?? []), t("skills.import.reviewBelow")].join(" "));
      setSource("");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("botPanel.skills.importError"));
    } finally {
      setImporting(false);
    }
  };

  const help = <>{featureEnabled ? t("skills.learned.hintOn") : t("skills.learned.hintOff")} {t("botPanel.skills.whenRelevant")}.</>;

  const [query, setQuery] = useState("");
  useEffect(() => setQuery(""), [bot.id]);
  const visible = filterPool(skills, query);
  const pool = filterPool(libraryPool, query);
  const filter = !loading && <SkillFilter remaining={managed.remaining} query={query} onChange={setQuery}
    searchable={Boolean(skills.length || libraryPool.length)} empty={Boolean(query.trim() && !visible.length && (!(plain ? adding === "library" : libraryOn) || !pool.length))} />;

  const [limit, setLimit] = useState("");
  useEffect(() => setLimit(String(bot.maxReplyActions ?? "")), [bot.id, bot.maxReplyActions]);
  const tail = (
    <>
      {skillWrites && (
        <PaneSection title={t("botPanel.skills.workRules")} plain={plain}>
          <div className={plain ? PLAIN_CARD : ""}>
            <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
              {t("botPanel.skills.editors")}
              <PillSelect
                ariaLabel={t("botPanel.skills.editors")}
                value={bot.skillEditors ?? "self"}
                options={[
                  { value: "self", label: t("botPanel.skills.noPeers") },
                  { value: "primary", label: t("botPanel.permissions.primary") },
                  { value: "peers", label: t("botPanel.skills.myPeers") },
                ]}
                onChange={skillEditors => dispatch({ type: "updateBot", botId: bot.id, patch: { skillEditors } })}
              />
            </div>
            <label className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
              {t("botPanel.skills.actions")}
              <span className="w-32">
                <input type="number" min={1} step={1} className={PLAIN_FIELD}
                  placeholder={t("botPanel.skills.unlimited")} value={limit}
                  onChange={event => setLimit(event.currentTarget.value)}
                  onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
                  onBlur={event => {
                    const field = event.currentTarget;
                    const value = field.value === "" ? null : field.valueAsNumber;
                    if (!field.validity.valid || (value !== null && !Number.isSafeInteger(value))) {
                      setLimit(String(bot.maxReplyActions ?? ""));
                    } else if (value !== (bot.maxReplyActions ?? null)) {
                      dispatch({ type: "updateBot", botId: bot.id, patch: { maxReplyActions: value } });
                    }
                  }}
                />
              </span>
            </label>
          </div>
        </PaneSection>
      )}
      {skillWrites && <WriteCommandCard bot={bot} taken={skills.map((skill) => skill.name)} onSaved={() => void refresh()} />}

      {skillWrites && <OrgSkillsCard bot={bot} onAdded={() => void refresh()} />}

      {overlays}
    </>
  );

  // The plain surface (the bot page's Skills modal, opened from its folder's
  // "..." menu, M-20261119-081; before it in place on Knowledge, #3400): one card labelled Skills with one
  // "+ Add" at the label's right whose menu says what each choice does (from
  // the library, upload a file, write a command, import from a link); "Learn
  // from use" a switch row of the card; each skill a row (the book icon, the
  // name in 14px, where it comes from and what it does grey under it, its
  // switch and menu at the right). No skill: one row with "+ Add". The
  // organization's skills and the command writer follow, each under its
  // grey label.
  if (plain) {
    const addItems: AddMenuItem[] = skillWrites ? [
      ...(libraryOn && libraryPool.length > 0 ? [{
        id: "library", icon: <Library />, title: t("botProfile.skills.addLibrary"), description: t("botProfile.skills.addLibraryDescription"),
        onChoose: () => setAdding("library"),
      }] : []),
      {
        id: "upload", icon: <Upload />, title: t("botProfile.skills.addUpload"), description: t("botProfile.skills.addUploadDescription"),
        onChoose: () => pickFiles.current?.(),
      },
      {
        id: "folder", icon: <FolderOpen />, title: t("botPanel.skills.upload.folder"), description: t("botPanel.skills.upload.folderHelp"),
        onChoose: () => pickFiles.current?.(true),
      },
      {
        id: "command", icon: <SquareSlash />, title: t("botProfile.skills.addCommand"), description: t("botProfile.skills.addCommandDescription"),
        onChoose: () => {
          const field = tailRef.current?.querySelector<HTMLElement>("[data-write-command] input");
          field?.scrollIntoView?.({ block: "center" });
          field?.focus({ preventScroll: true });
        },
      },
      ...(!libraryOn ? [{
        id: "import", icon: <Link />, title: t("botProfile.skills.addImport"), description: t("botProfile.skills.addImportDescription"),
        onChoose: () => setAdding("import"),
      }] : []),
    ] : [];
    const learningRow = learning && <div data-skill-learning="">{learning}</div>;
    const empty = !loading && skills.length === 0;
    const add = (className: string) => <AddMenu className={className} items={addItems} disabled={Boolean(working)} />;
    const allAssigned = skillWrites && libraryOn && libraryPool.length === 0 && assignedSkills.length > 0;
    return (
      <>
        <PaneSection title={t("botSettings.nav.skills")} help={help} action={empty ? undefined : add("")} plain data-skills-section="">
          <SkillBlocks key={bot.id} botId={bot.id} folders={managed.orphans} writable={skillWrites} refresh={refresh}>
          <ExtensionDrop key={bot.id} botId={bot.id} refresh={refresh} card pickRef={pickFiles} disabled={!skillWrites || Boolean(working)}>
            {!managed.orphans.length && learningRow}
            {filter}
            {adding === "library" && skillWrites && libraryPool.length > 0 && (
              <div data-skills-library="" className="flex flex-col">
                <div className="flex items-center gap-3 px-4 pb-1 pt-2.5">
                  <span className="min-w-0 flex-1 text-[12px] leading-4 text-ink-secondary">{t("botProfile.skills.addLibrary")}</span>
                  <button type="button" onClick={() => setAdding(null)} className={cn(PILL, "shrink-0")}>{t("common.cancel")}</button>
                </div>
                {pool.map((entry) => (
                  <div key={poolKey(entry)} className="flex min-h-[56px] items-center gap-3 px-4 py-2.5" data-skills-library-item={entry.name}>
                    <BookOpen aria-hidden="true" className="size-5 shrink-0 text-ink-secondary" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[14px] leading-5 text-ink">{poolLabel(entry)}</span>
                      {entry.description && <span className="line-clamp-2 text-[12px] leading-4 text-ink-secondary">{entry.description}</span>}
                    </span>
                    <button
                      type="button"
                      data-skills-add={entry.name}
                      disabled={Boolean(working)}
                      onClick={() => void addToBot(poolKey(entry)).then(() => setAdding(null))}
                      aria-label={`${t("common.add")} ${poolLabel(entry)}`}
                      className={cn(PILL, "shrink-0")}
                    >
                      {t("common.add")}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {adding === "import" && skillWrites && !libraryOn && (
              <div className="flex flex-col gap-1 px-4 py-2.5" data-skills-import="">
                <form
                  className="flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void importSkill();
                  }}
                >
                  <input
                    className={PLAIN_FIELD}
                    autoFocus
                    placeholder={t("botPanel.skills.importPlaceholder")}
                    aria-label={t("botPanel.skills.importAria")}
                    onKeyDown={preventImeSubmit}
                    value={source}
                    onChange={(e) => setSource(e.target.value)}
                  />
                  <button type="submit" disabled={importing || !source.trim()} className={cn(PILL, "shrink-0")}>
                    {importing ? t("botPanel.skills.importing") : t("botPanel.skills.import")}
                  </button>
                  <button type="button" onClick={() => setAdding(null)} className={cn(PILL, "shrink-0")}>{t("common.cancel")}</button>
                </form>
                {importMessage && <div className="text-[12px] text-ink-secondary">{importMessage}</div>}
              </div>
            )}
            {skillWrites && <ExtensionPendingRow />}
            {loading ? (
              <p className="px-4 py-2.5 text-[12px] leading-4 text-ink-secondary">{t("botPanel.loading")}</p>
            ) : skills.length === 0 ? (
              <div data-skills-empty="" className="flex min-h-[56px] items-center gap-3 px-4 py-2.5">
                <BookOpen aria-hidden="true" className="size-5 shrink-0 text-ink-secondary" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[14px] leading-5 text-ink">{t("botProfile.skills.emptyTitle")}</span>
                  <span className="text-[12px] leading-4 text-ink-secondary">{t("botProfile.skills.emptyLine")}</span>
                </span>
                {add("shrink-0")}
              </div>
            ) : (
              <ShowMoreFold
                items={visible}
                shown={SKILLS_SHOWN}
                keep={(skill) => skillStaysInView(skill, addedSkills)}
                render={(skill) => renderPlainSkillRow(rowActions, skill)}
                toggleAttr="data-skills-fold"
              />
            )}
            {allAssigned && (
              <p className="px-4 py-2.5 text-[12px] leading-4 text-ink-secondary">{t("botPanel.skills.allAssigned")}</p>
            )}
            {error && <p role="alert" className="px-4 py-2.5 text-[12px] text-danger">{error}</p>}
          </ExtensionDrop>
          </SkillBlocks>
          {managed.orphans.length > 0 && learningRow}
        </PaneSection>
        <div ref={tailRef} className="contents">{tail}</div>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PaneSection title={t("botPanel.skills.title")} help={help}>

        <SkillBlocks key={bot.id} botId={bot.id} folders={managed.orphans} writable={skillWrites} refresh={refresh}>
        <div>
        {filter}
        {renderClassicTop({
          skillWrites, libraryOn, libraryPool: pool, addFromLibrary, setAddFromLibrary, working, addToBot,
          dispatch, source, setSource, importing, importMessage, importSkill,
        })}

        {learning && <div className="mt-3" data-skill-learning="">{learning}</div>}

        {skillWrites && (
          <div className="mt-3">
            <SkillUpload botId={bot.id} disabled={Boolean(working)} onAdded={() => void refresh()} />
          </div>
        )}

        {loading ? (
          <div className="mt-3 text-[12px] text-ink-secondary">{t("botPanel.loading")}</div>
        ) : skills.length === 0 ? (
          <div className="mt-3"><PaneEmpty>{t("botPanel.skills.empty")}</PaneEmpty></div>
        ) : (
          <div className="-mx-3.5 mt-3 divide-y divide-hairline/40 border-t border-hairline/40">
            {visible.map((skill) => renderClassicSkillRow(rowActions, skill))}
          </div>
        )}
        {staged.length > 0 && (
          <div className="mt-2 text-[11.5px] text-warning">
            {t(staged.length === 1 ? "botPanel.skills.proposalOne" : "botPanel.skills.proposalMany", { count: String(staged.length) })}
          </div>
        )}
        {error && <div role="alert" className="mt-2 text-[12px] text-danger">{error}</div>}
        </div>
        </SkillBlocks>
      </PaneSection>

      {tail}
    </div>
  );
}
