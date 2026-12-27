// The right panel for a person of the organization, the counterpart of the
// bot panel and drawn as it is (M-20261207-002): the colour band under the
// round head buttons (the gear, then Close), the photo over the band's lower
// edge, "Name · Label" on one line, the round tabs (Profile, Library,
// Achievements) that move into the top bar once the body scrolls, and the
// bot panel's grey section labels over flat cards. The parts are the bot
// panel's own: PersonBanner (the banner drawing), BotPanelHeadButtons,
// NameTitleRow, PanelTabList, useCompactPanelHead, the head alignment and
// the open motion.
//
// Who they are comes from the Perspicax directory only, the groups you
// share, their bots shared with you, and what you can do (write to them).
// Nothing from a private thread shows here, and neither do their connected
// accounts nor a console link (#2117, JC 2026-11-05). The gear opens their
// profile page, read-only (D-20261207-003), or your own My profile on your
// own panel. Profile is the default tab (email, login, teams, then the groups
// in common and their bots shared with you, each only when there is one).
// The Library tab (#2117) is the bot panel's Library for the files you and
// this person have together. The Achievements tab (AchievementsPanel.tsx,
// 2026-10-26) is drawn for the narrow column: a compact summary (level,
// chosen title, points and a bar to the next level), the last unlocks, then
// every achievement as a grid of icons; title and points only when the
// public card carried them ("Show my title", "Show my points"). It never
// repeats the avatar and name of the header. A private card stays a private
// note: nobody reads another person's record, and the tab says they keep
// achievements private. Message hides while the viewer is already in their
// conversation with this person (2026-10-26); from a group or elsewhere it
// stays.
import { useRef, useState, type ReactNode } from "react";
import { Mail, MessageSquare, Settings, Users, X } from "lucide-react";

import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { CIRCLE_BUTTON } from "@/lib/circle-button";
import { PANEL_CARD, PANEL_LABEL } from "@/lib/grouped-card";
import { useBotPanelHeadAlign } from "@/lib/bot-panel-head-align";
import { useCompactPanelHead } from "@/lib/compact-panel-head";
import { PanelHeadBand } from "./PanelHeadBand";
import { useDockedPanelEntrance } from "@/lib/docked-panel-entrance";
import { useOpenMotion } from "@/lib/open-motion";
import { usePerspicaxOrg, type OrgDirectory } from "@/lib/perspicax-org";
import { personAvatarSrc } from "@/lib/profile-management";
import { personInitials } from "@/lib/people-dm";
import { viewerActorId } from "@/lib/viewer";
import {
  canMessagePerson,
  findPanelPerson,
  personDmGroup,
  personSharedBots,
  personTeams,
  sharedGroups,
  type PanelPerson,
} from "@/lib/person-panel";
import { hiddenKey, showInSidebar, useSidebarHidden } from "@/lib/sidebar-hidden";
import { BotAvatar } from "./Avatar";
import { PersonLibraryTab } from "./bot-settings/LibraryTab";
import { BotPanelHeadButtons } from "./bot-settings/BotPanelLayout";
import { HEAD_NAME_TEXT, HEAD_TITLE_TEXT, NameTitleRow } from "./bot-settings/BotNameTitleStack";
import { PanelTabList } from "./bot-settings/PanelTabList";
import { PersonAvatar } from "./MessageAuthor";
import { PersonBanner } from "./PersonBanner";
import { ShowMoreFold } from "./ShowMoreFold";
import { achievementTitleName } from "./achievements/MemberCard";
import { AchievementsPanel } from "./achievements/AchievementsPanel";
import { useAchievements } from "@/lib/achievements";
import { usePublicAchievement } from "@/lib/public-achievements";
import { useCaptionChrome, useMacInsetChrome } from "./DesktopCapabilities";
import { useOrgDirectory } from "./GroupPeoplePicker";
import { InlineEditableText } from "./bot-settings/InlineEditableText";
import { canEditPersonLabel, savePersonLabel, usePersonLabel } from "@/lib/person-labels";
import { PERSON_LABEL_MAX } from "../../shared/person-label";
import { DockedPanelResizeHandle, useDockedPanelWidth } from "./DockedPanelResize";
import { PILL } from "./SettingsPrimitives";
import { personLabel } from "@/lib/human-label";
import { shellTopbar } from "@/lib/shell-facts";

type PersonTab = "profile" | "library" | "achievements";
const TABS: readonly PersonTab[] = ["profile", "library", "achievements"];
/** The rows a list shows before its Show more line, as the bot panel's lists. */
const FOLDED_ROWS = 5;
const ROW_BUTTON = "flex min-h-[44px] w-full items-center gap-2.5 px-3 py-2 text-left text-[14px] leading-5 text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 md:min-h-0";

/** A section of the panel, as the bot panel draws its own: the grey label over a flat card. */
function PanelSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section data-person-section={id} aria-label={title} className="flex flex-col gap-2">
      <h3 className={PANEL_LABEL}>{title}</h3>
      <div className={cn(PANEL_CARD, "py-1")}>{children}</div>
    </section>
  );
}

/** One list of In common: a card that names what it lists in the section label's grey, then its rows. */
function SharedCard({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <div data-person-section={id} role="group" aria-label={title} className={cn(PANEL_CARD, "py-1")}>
      <p className={cn(PANEL_LABEL, "px-3 pb-0.5 pt-1.5")}>{title}</p>
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[36px] items-start justify-between gap-4 px-3 py-2 text-[14px] leading-5">
      <span className="shrink-0 text-ink-secondary">{label}</span>
      <span className="min-w-0 text-right text-ink [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

/** The Profile tab: who they are, then what the viewer shares with them (each list only when it has a row). */
function PersonProfileTab({ person, personId, directory }: { person: PanelPerson | null; personId: string; directory: OrgDirectory | null }) {
  const state = useStoreFields("groups", "bots");
  const dispatch = useStoreDispatch();
  const teams = personTeams(person, directory);
  const groups = sharedGroups(state.groups, personId);
  const bots = personSharedBots(state.bots, personId);
  return (
    <div className="flex flex-col gap-5 px-4 pb-6 max-lg:px-2">
      {!person && directory && (
        <p role="note" className={cn(PANEL_CARD, "px-3 py-2.5 text-[13px] leading-5 text-ink-secondary")}>{t("personPanel.notInDirectory")}</p>
      )}
      {person && (
        <PanelSection id="about" title={t("personPanel.about")}>
          {person.email && (
            <Field label={t("personPanel.email")}>
              <a href={`mailto:${person.email}`} className="inline-flex items-center gap-1 text-accent hover:underline"><Mail size={12} aria-hidden />{person.email}</a>
            </Field>
          )}
          {person.login && person.login !== person.email && <Field label={t("personPanel.login")}>{person.login}</Field>}
          <Field label={t("personPanel.teams")}>
            {teams.length
              ? teams.map((team) => (team.manager ? t("personPanel.teamManager", { name: team.name }) : team.name)).join(", ")
              : <span className="text-ink-secondary">{t("personPanel.noTeams")}</span>}
          </Field>
        </PanelSection>
      )}
      {(groups.length > 0 || bots.length > 0) && (
        <section data-person-section-group="in-common" aria-label={t("personPanel.inCommon")} className="flex flex-col gap-2">
          <h3 className={PANEL_LABEL}>{t("personPanel.inCommon")}</h3>
          {groups.length > 0 && (
            <SharedCard id="groups" title={t("personPanel.sharedGroups")}>
              <ShowMoreFold items={groups} shown={FOLDED_ROWS} toggleAttr="data-person-groups-fold" render={(group) => (
                <button key={group.id} type="button" onClick={() => dispatch({ type: "select", id: group.id })} className={ROW_BUTTON}>
                  <Users size={16} className="shrink-0 text-ink-secondary" aria-hidden />
                  <span className="truncate">{group.name}</span>
                </button>
              )} />
            </SharedCard>
          )}
          {bots.length > 0 && (
            <SharedCard id="bots" title={t("personPanel.sharedBots")}>
              <ShowMoreFold items={bots} shown={FOLDED_ROWS} toggleAttr="data-person-bots-fold" render={(bot) => (
                <button key={bot.id} type="button" onClick={() => dispatch({ type: "select", id: bot.id })} className={ROW_BUTTON}>
                  <BotAvatar bot={bot} state="idle" size={28} animated={false} />
                  {/* name, then the title under it (JC: never side by side) */}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span data-person-bot-name="" className="truncate">{bot.name}</span>
                    {bot.title && <span data-person-bot-title="" className="truncate text-[12.5px] leading-4 text-ink-secondary">{bot.title}</span>}
                  </span>
                </button>
              )} />
            </SharedCard>
          )}
        </section>
      )}
    </div>
  );
}

export function PersonPanel({ personId, directory: given, initialTab = "profile" }: { personId: string; directory?: OrgDirectory | null; initialTab?: PersonTab }) {
  const state = useStoreFields("config", "groups", "activeView", "selectedId");
  const dispatch = useStoreDispatch();
  const { padClass, dragProps } = useCaptionChrome();
  const { macInset, browser } = useMacInsetChrome();
  const org = usePerspicaxOrg();
  const loaded = useOrgDirectory(given === undefined);
  const directory = given === undefined ? loaded : given;
  const hidden = useSidebarHidden();
  const viewerId = viewerActorId(state.config);
  const person = findPanelPerson(directory, personId);
  const name = personLabel(person?.name, person?.login, personId);
  const avatarUrl = personAvatarSrc(person?.avatarUrl);
  const dm = personDmGroup(state.groups, personId);
  // already in the conversation with them: Message would only reopen it
  const inTheirDm = Boolean(dm && state.activeView === "chat" && state.selectedId === dm.id);
  const canMessage = canMessagePerson(person, viewerId) && !inTheirDm;
  const isHidden = hidden.items.some((item) => hiddenKey(item.kind, item.id) === hiddenKey("person", personId));
  const label = usePersonLabel(personId);
  const mayEditLabel = canEditPersonLabel({
    personId,
    viewerId,
    viewerAdmin: org?.viewerRole === "admin",
    managedTeamIds: directory?.viewer?.managedTeamIds,
    personTeamIds: (person?.teams ?? []).map((team) => team.id),
  });
  const saveLabel = mayEditLabel ? (next: string) => { void savePersonLabel(personId, next).catch(() => dispatch({ type: "error", message: t("personLabel.saveError") })); } : undefined;
  const publicCard = usePublicAchievement(personId);
  const titleName = publicCard ? achievementTitleName(publicCard.title) : null;
  // the person's own "Show my points" / "Show my title": the server leaves
  // what they hid off the card, for everyone, the viewer included
  const ownPanel = personId.trim().toLowerCase() === viewerId;
  const ownBanner = useAchievements().snapshot?.card?.banner;
  const [tab, setTab] = useState<PersonTab>(initialTab);
  const dockedPanel = useDockedPanelWidth();
  const close = () => dispatch({ type: "openPersonPanel", personId: null });
  // the opening (#6319): the bot panel's spring and cascade, never replayed when the open panel changes person
  const asideRef = useRef<HTMLElement | null>(null);
  const openMotion = useOpenMotion(asideRef, "sheet", useDockedPanelEntrance("person-panel"));
  const headAlign = useBotPanelHeadAlign();
  const { bodyRef, tabsRef, compact, covered, onBodyScroll } = useCompactPanelHead();
  const tabList = (inBar: boolean) => (
    <PanelTabList
      tabs={TABS}
      current={tab}
      onChoose={setTab}
      ariaLabel={t("personPanel.tabsAria")}
      labelOf={(id) => t(`personPanel.tab.${id}`)}
      inBar={inBar}
      tabProps={inBar ? undefined : (id) => ({ id: `person-tab-${id}`, "aria-controls": `person-panel-${id}`, "data-person-tab": id })}
    />
  );
  // the gear: their profile page, read-only (D-20261207-003); on your own panel, your My profile as it is
  const gearLabel = ownPanel ? t("myProfile.open") : t("personPanel.view");

  return (
    <aside
      ref={asideRef}
      role="dialog"
      aria-labelledby="person-panel-title"
      data-person-panel={personId}
      style={{ width: dockedPanel.width }}
      {...openMotion}
      className="app-docked-panel relative flex h-full min-w-0 shrink-0 flex-col border-l-[0.5px] border-pane-edge bg-[var(--bot-panel-bg)] outline-none max-lg:absolute max-lg:inset-0 max-lg:z-40 max-lg:w-auto!"
      onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) close(); }}
    >
      <DockedPanelResizeHandle label={t("computer.resizeAria")} panel={dockedPanel} />
      {(macInset || browser) && <div className={cn("content-topbar-strip", compact && "relative z-10 bg-[var(--bot-panel-bg)]")} />}
      {/* The round buttons over the colour band, as the bot panel's: the gear, then Close. */}
      <div
        ref={shellTopbar}
        {...dragProps}
        className={cn(
          "content-topbar relative z-20 flex h-12 shrink-0 items-center justify-end px-3 pointer-events-none",
          padClass,
          compact ? "bg-[var(--bot-panel-bg)]" : "bg-transparent!",
        )}
      >
        <PanelHeadBand shown={covered} />
        {compact && <div className="pointer-events-none absolute inset-x-14 flex justify-center [&>*]:pointer-events-auto">{tabList(true)}</div>}
        <BotPanelHeadButtons offered={{
          gear: (
            <button
              type="button"
              data-person-panel-gear=""
              onClick={() => dispatch(ownPanel ? { type: "showProfile" } : { type: "showProfile", personId })}
              aria-label={gearLabel}
              title={gearLabel}
              className={CIRCLE_BUTTON}
            >
              <Settings size={18} strokeWidth={1.75} />
            </button>
          ),
          close: (
            <button type="button" data-person-panel-close="" onClick={close} aria-label={t("personPanel.close")} title={t("personPanel.close")} className={CIRCLE_BUTTON}>
              <X size={18} strokeWidth={1.75} />
            </button>
          ),
        }} />
      </div>
      <div
        ref={bodyRef}
        onScroll={onBodyScroll}
        data-open-motion-cascade=""
        className="content-card-body absolute inset-0 flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden [&>*]:shrink-0"
      >
        <div data-person-panel-banner-block="" data-open-motion-still="" className="relative shrink-0">
          <PersonBanner fields={ownPanel ? ownBanner : undefined} heightClass="h-[96px]" scrollRef={bodyRef} />
        </div>
        {/* The photo over the band's lower edge, "Name · Label", then the
            role line and Message; one alignment for all (headAlign). */}
        <div data-person-panel-head="" data-person-panel-head-align={headAlign} className={cn("-mt-8 flex shrink-0 flex-col px-3 max-lg:px-2", headAlign === "left" ? "items-start" : "items-center")}>
          <div className={cn("flex pt-3", headAlign === "left" ? "justify-start" : "justify-center")}>
            <span data-person-panel-photo="" className="flex shrink-0 rounded-full bg-[var(--bot-panel-bg)] ring-1 ring-hairline/60">
              <PersonAvatar avatarUrl={avatarUrl} initials={personInitials(name)} size={64} presenceId={personId} presenceRing="border-[var(--bot-panel-bg)]" />
            </span>
          </div>
          {/* The label sits after the name, as a bot's title does: editable
              by the person, an admin and their team manager; plain text
              otherwise. Empty, an editor still finds Add a label under it. */}
          <NameTitleRow
            className="mt-[9px]"
            align={headAlign}
            name={<span id="person-panel-title" role="heading" aria-level={2} className={cn(HEAD_NAME_TEXT, "max-w-full truncate")}>{name}</span>}
            title={label ? <InlineEditableText value={label} maxLength={PERSON_LABEL_MAX} placeholder={t("personLabel.add")} ariaLabel={t("personLabel.edit")} onSave={saveLabel} className={HEAD_TITLE_TEXT} /> : null}
          />
          {!label && saveLabel && (
            <InlineEditableText value="" maxLength={PERSON_LABEL_MAX} placeholder={t("personLabel.add")} ariaLabel={t("personLabel.edit")} onSave={saveLabel} muted className="mt-1 text-[13px] leading-5" />
          )}
          {person && (person.role === "admin" || person.disabled) && (
            <span data-person-panel-role="" className="mt-1 text-[13px] leading-5 text-ink-secondary">
              {[person.role === "admin" ? t("personPanel.role.admin") : "", person.disabled ? t("personPanel.disabled") : ""].filter(Boolean).join(" · ")}
            </span>
          )}
          {canMessage && (
            <button
              type="button"
              data-person-action="message"
              onClick={() => {
                if (isHidden) showInSidebar(hiddenKey("person", personId));
                if (dm) dispatch({ type: "select", id: dm.id });
                else dispatch({ type: "openPeopleDm", principalId: person!.principalId });
              }}
              className={cn(PILL, "mt-3")}
            >
              <MessageSquare size={14} aria-hidden />
              {t("personPanel.message")}
            </button>
          )}
        </div>
        {/* The tabs; once scrolled to the top they move into the top bar, as the bot panel's. */}
        <div ref={tabsRef} data-person-panel-tabs="" className={cn("flex px-3 pb-2.5 pt-4 max-lg:px-2", headAlign === "left" ? "justify-start" : "justify-center", compact && "invisible")}>
          {tabList(false)}
        </div>

        <div role="tabpanel" id="person-panel-profile" aria-labelledby="person-tab-profile" data-person-tabpanel="profile" hidden={tab !== "profile"}>
          <PersonProfileTab person={person} personId={personId} directory={directory} />
        </div>
        <div role="tabpanel" id="person-panel-library" aria-labelledby="person-tab-library" data-person-tabpanel="library" hidden={tab !== "library"}>
          {tab === "library" && <PersonLibraryTab personId={personId} />}
        </div>
        <div role="tabpanel" id="person-panel-achievements" aria-labelledby="person-tab-achievements" data-person-tabpanel="achievements" hidden={tab !== "achievements"} className="px-4 pb-6 max-lg:px-2">
          {publicCard ? (
            <AchievementsPanel
              card={publicCard}
              title={titleName}
              emptyText={publicCard.unlocked.length === 0 ? t("personPanel.achievements.empty") : undefined}
              onOpenPage={ownPanel ? () => dispatch({ type: "showAchievements" }) : undefined}
            />
          ) : <p className="text-[12.5px] text-ink-secondary">{t("personPanel.achievements.private")}</p>}
        </div>
      </div>
    </aside>
  );
}
