// Achievements, a full page of the content frame (activeView "achievements";
// store action showAchievements, from the account menu, the person panel's
// Achievements tab and the `#achievements/<category>` address). The Tools
// page header since 2026-11-06 (the Team map standard, content-page.tsx):
// the trophy, the title, the unlocked count and a grey line; on the right
// the points, the streak, the settings button and the ☰ menu. The toolbar
// row under it: the status segment (All, Unlocked, Locked), the search and
// Filters (the category with each one's unlocked count, the reward).
// Under it, AchievementsPage in the centred column. Inside My profile the
// tab is the journal (journal/AchievementJournal.tsx): recent unlocks, grouped
// categories, inline filters and the detail window. The settings open
// Edit profile (#6129, #6476).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Flame, Settings, Trophy } from "lucide-react";
import { isBackShortcut } from "@/lib/back-shortcut";
import { historyTakesBack } from "@/lib/place-history";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { unlocksFromSnapshot, useAchievements } from "@/lib/achievements";
import type { AchievementCategory } from "../../../shared/achievements";
import type { AchievementsCategory } from "@/state/store";
import { shallowEqual, useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { useCaptionChrome } from "../DesktopCapabilities";
import {
  PAGE_FIELD_LABEL, PAGE_FILTER_RESET, PAGE_INDICATOR, PAGE_PRIMARY_BUTTON, PAGE_SELECT,
  PageBody, PageFilters, PageHeader, PageMenu, PageMenuItem, PageMenuSeparator, PageSearch, PageSection, PageSegment, PageTopStrip, useDismissMenus,
} from "../content-page";
import { profileInitials, profileLabel } from "../SidebarProfileMenu";
import { useProfileInnerBack } from "../my-profile/ProfileViewFrame";
import { AchievementSettingsPage, AchievementsPage, achievementCategoryLabel, formatPoints } from "./AchievementsPage";
import { AchievementJournal } from "./journal/AchievementJournal";
import {
  ACHIEVEMENTS_SCREEN_CATEGORIES, achievementCategoryCounts, achievementRewardFilterLabel, achievementRewardFilters,
  type AchievementRewardFilter, type AchievementStatusFilter, type AchievementsNavCategory,
} from "./achievement-filters";
import { achievementTitleName, MemberCard } from "./MemberCard";

/** What the page shows: a category, or the settings (the ☰ menu's Settings). */
export type AchievementsScreenCategory = AchievementsCategory;
export { ACHIEVEMENTS_SCREEN_CATEGORIES, achievementCategoryCounts, type AchievementCategoryCounts, type AchievementsNavCategory } from "./achievement-filters";

export function AchievementsScreen({ initialCategory, profileView }: {
  initialCategory?: AchievementsScreenCategory;
  profileView?: "achievements" | "profile-edit";
}) {
  const dispatch = useStoreDispatch();
  const { dragProps, noDragStyle, controlsShiftStyle } = useCaptionChrome();
  const { snapshot, status: availability } = useAchievements();
  const focus = useStoreSelector((state) => state.achievementsFocus);
  const start = initialCategory ?? focus.category;
  const [category, setCategory] = useState<AchievementsNavCategory>(start === "settings" ? "all" : start);
  const [summaryView, setSummaryView] = useState(start === "all" || start === "settings");
  const [groupId, setGroupId] = useState<string | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [status, setStatus] = useState<AchievementStatusFilter>("all");
  const [reward, setReward] = useState<AchievementRewardFilter>("all");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(focus.achievementId ?? null);
  const mainRef = useRef<HTMLElement>(null);
  const filtersRef = useRef<HTMLDetailsElement>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  useDismissMenus([filtersRef, menuRef]);

  // A link to another category (or to the settings) while the page shows re-selects it.
  const seen = useRef(focus.nonce);
  const wasEditing = useRef(profileView === "profile-edit");
  useEffect(() => {
    if (seen.current === focus.nonce) return;
    seen.current = focus.nonce;
    if (profileView) {
      const returning = wasEditing.current && profileView === "achievements";
      wasEditing.current = profileView === "profile-edit";
      if (wasEditing.current || (returning && focus.category === "all" && !focus.achievementId)) return;
      setOpenId(focus.achievementId ?? null);
    }
    // the settings are Edit profile, a view of its own (the store opens it)
    if (focus.category === "settings") return;
    setCategory(focus.category);
    setSummaryView(focus.category === "all");
    setGroupId(null);
    if (focus.achievementId) {
      setStatus("all");
      setReward("all");
      setSearch("");
      setOpenId(focus.achievementId);
    }
  }, [focus, profileView]);

  // The page takes focus so Escape and Cmd/Ctrl+[ work at once; Tab then
  // reaches the header's controls.
  useEffect(() => { mainRef.current?.focus({ preventScroll: true }); }, []);

  useProfileInnerBack(() => {
    if (profileView !== "achievements" || !openId) return false;
    setOpenId(null);
    return true;
  });

  const back = () => dispatch({ type: "showChat" });
  const closeMenus = () => { for (const menu of [filtersRef.current, menuRef.current]) menu?.removeAttribute("open"); };
  const openSettings = () => dispatch({ type: "showAchievements", category: "settings" });
  const settingsLabel = t("achievements.settings.cardSettings");

  const counts = achievementCategoryCounts(new Set((snapshot?.items ?? []).filter((item) => item.unlockedAt).map((item) => item.id)));
  const activeFilters = (category !== "all" ? 1 : 0) + (reward !== "all" ? 1 : 0);
  const clearFilters = () => { setCategory("all"); setReward("all"); };
  const pointsLabel = snapshot ? `${t("achievements.colleaguePoints", { points: formatPoints(snapshot.points) })}, ${t("achievements.level", { level: snapshot.level.level })}` : "";

  const categorySelect = (
    <select aria-label={t("achievements.categories")} data-achievement-category-select="" value={category} onChange={(event) => setCategory(event.target.value as AchievementsNavCategory)} className={PAGE_SELECT}>
      {ACHIEVEMENTS_SCREEN_CATEGORIES.map((id) => (
        <option key={id} value={id} data-achievement-category={id}>{achievementCategoryLabel(id)} ({counts[id].unlocked}/{counts[id].total})</option>
      ))}
    </select>
  );
  const rewardSelect = (
    <select aria-label={t("achievements.rewardFilter")} data-achievement-reward-select="" value={reward} onChange={(event) => setReward(event.target.value as AchievementRewardFilter)} className={PAGE_SELECT}>
      {achievementRewardFilters(unlocksFromSnapshot(snapshot ?? { rewards: [] })).map((id) => <option key={id} value={id}>{achievementRewardFilterLabel(id)}</option>)}
    </select>
  );
  const segment = (
    <PageSegment label={t("achievements.filter")} value={status} onChange={setStatus} options={[
      { value: "all", label: t("achievements.category.all") },
      { value: "unlocked", label: t("achievements.filter.unlocked") },
      { value: "locked", label: t("achievements.filter.locked") },
    ]} />
  );
  const searchBox = <PageSearch value={search} onChange={setSearch} placeholder={t(profileView ? "achievements.searchLabel" : "achievements.search")} label={t("achievements.searchLabel")} data-achievement-search="" />;
  const list = { category, status, reward, search, openId, onOpenChange: setOpenId };
  if (profileView === "profile-edit") {
    return <ProfileCardSettings />;
  }
  if (profileView === "achievements") {
    const ready = availability === "ready" && snapshot;
    const edit = () => dispatch({ type: "showProfile", view: "profile-edit" });
    const pickSummary = () => {
      setSummaryView(true);
      setCategory("all");
      setGroupId(null);
    };
    const pickCategory = (id: AchievementCategory) => {
      setSummaryView(false);
      setCategory(id);
      setGroupId(null);
    };
    const pickGroup = (id: AchievementCategory, nextGroup: string) => {
      setSummaryView(false);
      setCategory(id);
      setGroupId(nextGroup);
    };
    const reset = () => {
      pickSummary();
      setStatus("all");
      setReward("all");
      setSearch("");
      setOpenId(null);
    };
    return (
      <>
        <PageHeader name="achievements" icon={Trophy} title={t("achievements.menu")}
          subtitle={t("achievements.pageSubtitle")}
          actions={ready && <button type="button" className={PAGE_PRIMARY_BUTTON} onClick={edit} data-achievements-settings-open="">{t("achievements.cardSettings")}</button>}
        />
        <AchievementJournal
          summary={summaryView}
          category={category}
          groupId={groupId}
          status={status}
          reward={reward}
          search={search}
          openId={openId}
          railOpen={railOpen}
          onSummary={pickSummary}
          onCategory={pickCategory}
          onGroup={pickGroup}
          onStatus={setStatus}
          onReward={setReward}
          onSearch={setSearch}
          onOpen={setOpenId}
          onRail={setRailOpen}
          onClear={reset}
          onSettings={edit}
        />
      </>
    );
  }

  return (
    <main
      ref={mainRef}
      tabIndex={-1}
      data-achievements-screen=""
      className="flex h-full min-w-0 flex-1 flex-col bg-app outline-none"
      onKeyDown={(event) => {
        // Escape (unless a popover inside already took it) closes an open
        // menu, then leaves the settings, then goes back; Cmd/Ctrl+[ goes back.
        if (event.defaultPrevented) return;
        if (event.key === "Escape" && (filtersRef.current?.open || menuRef.current?.open)) { event.preventDefault(); closeMenus(); return; }
        if (event.key === "Escape" || isBackShortcut(event)) { event.preventDefault(); if (!historyTakesBack(event.nativeEvent)) back(); }
      }}
    >
      <PageTopStrip />
      <PageHeader
        name="achievements"
        icon={Trophy}
        title={t("achievements.menu")}
        count={t("achievements.unlockedCount", { count: counts.all.unlocked, total: counts.all.total })}
        subtitle={t("achievements.pageSubtitle")}
        {...dragProps}
        topbar
        primaryStyle={noDragStyle}
        actionsStyle={{ ...noDragStyle, ...controlsShiftStyle }}
        primary={<>
          {segment}
          {searchBox}
          <div className="ml-auto">
            <PageFilters name="achievements" menuRef={filtersRef} activeCount={activeFilters}>
              <FilterField label={t("achievements.categories")}>{categorySelect}</FilterField>
              <FilterField label={t("achievements.rewardFilter")}>{rewardSelect}</FilterField>
              {activeFilters > 0 && <button type="button" data-achievement-filter-reset="" onClick={clearFilters} className={PAGE_FILTER_RESET}>{t("routines.scope.reset")}</button>}
            </PageFilters>
          </div>
        </>}
        actions={<>
          {snapshot && <span role="status" data-achievement-points="" title={pointsLabel} aria-label={pointsLabel} className={cn(PAGE_INDICATOR, "font-medium text-ink")}>
            <Trophy size={14} className="text-[var(--trophy-gold)]" aria-hidden="true" />{formatPoints(snapshot.points)}
          </span>}
          {snapshot && snapshot.streak > 0 && <span role="status" data-achievement-streak="" title={t("achievements.streak", { days: snapshot.streak })} aria-label={t("achievements.streak", { days: snapshot.streak })} className={cn(PAGE_INDICATOR, "text-ink")}>
            <Flame size={14} className="text-[#f97316]" aria-hidden="true" />{snapshot.streak}
          </span>}
          <button
            type="button"
            data-achievements-settings-open=""
            aria-label={settingsLabel}
            title={settingsLabel}
            onClick={openSettings}
            className={PAGE_PRIMARY_BUTTON}
          >
            {settingsLabel}
          </button>
          <PageMenu name="achievements" menuRef={menuRef} label={t("achievements.pageMenu")}>
            <PageMenuItem icon={Trophy} current data-achievements-menu-list="" onClick={closeMenus}>{t("achievements.panel.all")}</PageMenuItem>
            <PageMenuSeparator />
            <PageMenuItem icon={Settings} data-achievements-menu-settings="" onClick={() => { closeMenus(); openSettings(); }}>{t("achievements.settings.title")}</PageMenuItem>
          </PageMenu>
        </>}
      />
      <PageBody data-achievements-pane="">
        <AchievementsPage {...list} />
      </PageBody>
    </main>
  );
}

// Edit profile uses the existing card settings until its dedicated page lands.
function ProfileCardSettings() {
  const dispatch = useStoreDispatch();
  const { snapshot } = useAchievements();
  const { profile, viewer } = useStoreSelector((state) => ({ profile: state.config?.profile, viewer: state.config?.viewer }), shallowEqual);
  const person = { name: profile?.name?.trim() || viewer?.name?.trim(), email: profile?.email?.trim() || viewer?.email?.trim() };
  const isPublic = snapshot?.settings.public;
  return (
    <>
      <PageHeader name="profile-edit" icon={Settings} title={t("myProfile.edit.title")} subtitle={t("achievements.settings.subtitle")}
        actions={snapshot && <button type="button" className={PAGE_PRIMARY_BUTTON} onClick={() => dispatch({ type: "profileBack" })}>{t("settings.card.done")}</button>} />
      {snapshot && (
        <PageSection title={t("myProfile.edit.preview")}>
          <MemberCard name={profileLabel(person)} initials={profileInitials(person)} avatarUrl={profile?.avatarUrl}
            title={isPublic && snapshot.settings.showTitle !== false ? achievementTitleName(snapshot.settings.title) : null}
            pointsText={isPublic && snapshot.settings.showPoints !== false ? formatPoints(snapshot.points) : null}
            level={snapshot.level.level} rows={[]} variant="panel" />
        </PageSection>
      )}
      <div className="mt-5" data-achievements-settings-page=""><AchievementSettingsPage /></div>
    </>
  );
}

function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className={PAGE_FIELD_LABEL}>{label}</span>{children}</label>;
}

