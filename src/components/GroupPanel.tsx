// The group's right side panel. It is the bot panel (BotSettingsDialog)
// adapted to a group: the same docked shell, top bar, big avatar, name and
// tab strip, so a group and a bot read as one design. 2026-11-03 (JC): the
// tabs are Details (the bot's Details sections, for the group), Members
// (people, bots with the lead set on its row, Leave group, then every other
// setting under Advanced, folded by default), Instructions, Memory, Library
// and Computer. 2026-11-06 (JC): Instructions and Memory are hidden for now
// (GROUP_PANEL_HIDDEN_TABS), so the strip holds on one line as on a bot. The roster and the Advanced settings come from GroupView,
// which owns their state. Every group setting lives here: there is no
// separate setup dialog.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";

import { type Bot, type Group } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { DockedPanelResizeHandle, useDockedPanelWidth } from "./DockedPanelResize";
import { CIRCLE_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { TabIndicator, TabIndicatorGroup } from "@/components/TabIndicator";
import { t } from "@/lib/i18n";
import { BotAvatar } from "./Avatar";
import { ExportTranscriptMenu } from "./ExportTranscriptMenu";
import { GroupMemoryTab } from "./GroupMemoryTab";
import { MarkdownEditor } from "./markdown/MarkdownEditor";
import { InlineEditableText } from "./bot-settings/InlineEditableText";
import { DescriptionInfo } from "./bot-settings/DescriptionInfo";
import { useCaptionChrome, useMacInsetChrome } from "./DesktopCapabilities";
import { normalizeState } from "@/lib/mascot";
import { HelpTip } from "./SettingsPrimitives";
import { GroupBotPayers } from "./GroupBotPayers";
import { useAdvancedMode } from "@/lib/interface-mode";
import { showsGroupCostNotice } from "@/lib/usage-notices";
import { GROUP_PANEL_TABS, groupLeadBotId, visibleGroupPanelTabs, type GroupPanelTab } from "@/lib/group-panel";
import { shellTopbar } from "@/lib/shell-facts";
import { lazyScreen } from "./lazy-screen";
import { PersonAvatar } from "./MessageAuthor";
import { GroupPictureButton } from "./group-panel/GroupPictureButton";
import { useGroupPicture } from "@/hooks/use-group-picture";

// The Details and Computer tabs pull the routines page, the computer panel and
// the diff view: loaded when the tab opens, never on the launch path.
const GroupDetailsTab = lazyScreen("GroupDetailsTab", async () => (await import("./group-panel/GroupDetailsTab")).GroupDetailsTab);
const GroupComputerTab = lazyScreen("GroupComputerTab", async () => (await import("./group-panel/GroupComputerTab")).GroupComputerTab);

function groupComputerBots(ownBots: readonly Bot[]): Bot[] {
  return ownBots.filter((bot) => bot.computer !== "off");
}
import { GroupLibraryTab } from "./bot-settings/LibraryTab";

export { GROUP_PANEL_TABS, type GroupPanelTab };

const tabLabel = (tab: GroupPanelTab) =>
  tab === "instructions" ? t("groupPanel.tab.instructions")
    : tab === "memory" ? t("groupPanel.tab.memory")
      : tab === "members" ? t("groupPanel.tab.members")
        // The bot panel names the same tab Activity (2026-11-06, JC).
        : tab === "details" ? t("botPanel.tab.activity")
          : t(`botPanel.tab.${tab}`);

/** Members > Advanced: every setting that is not the roster, folded by
 * default (JC, 2026-11-03: nothing dropped, full detail one click away). */
export function AdvancedDisclosure({ groupId, children, defaultOpen = false }: { groupId: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = `group-advanced-${groupId}`;
  return (
    <section data-group-advanced={open ? "open" : "closed"} className="flex flex-col gap-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        data-group-advanced-toggle=""
        onClick={() => setOpen((value) => !value)}
        className="-mx-1 flex items-center gap-1 self-start rounded-md px-1 py-0.5 text-[13px] leading-[18px] text-ink-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        {t("botPanel.tab.advanced")}
        <ChevronDown size={13} aria-hidden="true" className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {open && <div id={bodyId} className="flex flex-col gap-4">{children}</div>}
    </section>
  );
}

/** Up to three member faces overlapped in a square, the group's avatar; the
 * group's own picture instead once it has one (M-20261207-033), drawn by the
 * shared round picture (PersonAvatar), the faces again if it fails to load. */
export function GroupAvatarStack({ members, size, picture }: { members: Bot[]; size: number; picture?: string | null }) {
  const own = useGroupPicture(picture);
  if (own.url) {
    return (
      <span data-group-picture="" className="flex shrink-0 items-center justify-center" style={{ width: size, height: size }} aria-hidden="true">
        <PersonAvatar avatarUrl={own.url} initials="" size={size} onError={own.failed} />
      </span>
    );
  }
  const shown = members.slice(0, 3);
  if (shown.length <= 1) {
    return (
      <span className="flex shrink-0 items-center justify-center" style={{ width: size, height: size }} aria-hidden="true">
        {shown[0] && <BotAvatar bot={shown[0]} state="happy" size={size} animated={false} />}
      </span>
    );
  }
  const face = Math.round(size * (shown.length === 2 ? 0.62 : 0.56));
  const spots = shown.length === 2
    ? ["left-0 top-0", "right-0 bottom-0"]
    : ["left-0 top-0", "right-0 top-[18%]", "left-[22%] bottom-0"];
  return (
    <span className="relative block shrink-0" style={{ width: size, height: size }} aria-hidden="true">
      {shown.map((bot, index) => (
        <span key={bot.id} className={cn("absolute rounded-full", spots[index])}>
          <BotAvatar bot={bot} state={normalizeState(bot.mascotExpression) ?? "happy"} size={face} animated={false} />
        </span>
      ))}
    </span>
  );
}

/** A titled block inside the group panel's tabs, with the same heading tone
 * and inner rhythm as the bot panel's Details sections (flex gap-2, a quiet
 * 13px heading). Section bodies (the member roster, the responder select)
 * stay their own components; this only frames them so a group and a bot read
 * as one design. */
export function PanelSection({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-2", className)}>
      <h3 className="text-[13px] font-normal leading-[18px] text-ink-secondary">{title}</h3>
      {children}
    </section>
  );
}

export function GroupPanel({
  group,
  members,
  roster,
  advanced,
  showAdvanced = true,
  canEdit,
  canAddBot = false,
  onLeave,
  readOnlyNote = false,
  arriving = true,
}: {
  /** False when the panel was already open as the room opened: it is part of
   * the room's first frame, not a panel being opened, so it does not slide in. */
  arriving?: boolean;
  group: Group;
  members: Bot[];
  /** People and bots (with the lead on its row), rendered by GroupView: the Members tab. */
  roster: ReactNode;
  /** Default responder, @all, turn limit, working folder and Manage members,
   * rendered by GroupView; null for a remote client. Members > Advanced. */
  advanced: ReactNode;
  /** Whether the disclosure and all of its contents are visible. */
  showAdvanced?: boolean;
  /** The viewer may bring a bot in (a Suggestions row opens Members). */
  canAddBot?: boolean;
  /** Leave group, at the bottom of Members; absent when the viewer cannot leave. */
  onLeave?: () => void;
  /** Rename and instructions: the group's owner, never a remote client. */
  canEdit: boolean;
  /** Organization server: someone else owns the group; say why it is read-only. */
  readOnlyNote?: boolean;
}) {
  const state = useStoreFields("bots");
  const dispatch = useStoreDispatch();
  const { padClass, dragProps } = useCaptionChrome();
  const { macInset, browser } = useMacInsetChrome();
  const dialogRef = useRef<HTMLElement | null>(null);
  const advancedMode = useAdvancedMode();
  // The viewer's own bots in the group: the lists, activity and computer
  // the panel may read are theirs (someone else's bot shows its face only).
  const ownBots = useMemo(() => {
    const own = new Set((state.bots ?? []).map((bot) => bot.id));
    return members.filter((bot) => own.has(bot.id));
  }, [members, state.bots]);
  const computerBots = groupComputerBots(ownBots);
  const leadBotId = groupLeadBotId(group, members);
  const tabs = visibleGroupPanelTabs({ advanced: advancedMode, hasComputer: computerBots.length > 0 });
  const [picked, setTab] = useState<GroupPanelTab>("details");
  const tab: GroupPanelTab = tabs.includes(picked) ? picked : "details";
  // The one app-wide docked-panel width: the group opens at the width the bot
  // panel was left at, and its resize handle is the shared one.
  const dockedPanel = useDockedPanelWidth();
  const [bulletin, setBulletin] = useState(group.bulletin);
  useEffect(() => setBulletin(group.bulletin), [group.bulletin]);

  const closePanel = () => dispatch({ type: "toggleSettings", open: false });
  const saveName = (next: string) => dispatch({ type: "patchGroup", groupId: group.id, patch: { name: next } });
  const saveBulletin = () => {
    if (bulletin !== group.bulletin) dispatch({ type: "patchGroup", groupId: group.id, patch: { bulletin } });
  };

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    dialog?.focus();
    const onKey = (event: KeyboardEvent) => {
      // A dialog opened from inside this one owns Escape while it is up.
      const nested = dialog?.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
      if (nested && nested.getClientRects().length > 0) return;
      if (dialog && event.target instanceof Node && !dialog.contains(event.target)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        dispatch({ type: "toggleSettings", open: false });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previousFocus?.focus();
    };
  }, [dispatch]);

  return (
    <aside
      ref={dialogRef}
      role="dialog"
      aria-labelledby="group-panel-title"
      tabIndex={-1}
      data-testid="group-panel"
      style={{ width: dockedPanel.width }}
      data-arriving={arriving ? "" : undefined}
      className={cn("app-docked-panel relative flex h-full min-w-0 shrink-0 flex-col border-l-[0.5px] border-pane-edge bg-app outline-none max-lg:absolute max-lg:inset-0 max-lg:z-40 max-lg:w-auto!", arriving && "animate-panel-in")}
    >
      <DockedPanelResizeHandle label={t("computer.resizeAria")} panel={dockedPanel} />
      {(macInset || browser) && <div className="content-topbar-strip" />}
      <div ref={shellTopbar} {...dragProps} className={cn("content-topbar relative flex h-12 shrink-0 items-center justify-between px-3", padClass)}>
        <span />
        <div className="flex items-center gap-2">
          <ExportTranscriptMenu title={group.name} messages={group.messages} source={group} isGroup />
          <button type="button" onClick={closePanel} aria-label={t("common.close")} title={t("common.close")} className={CIRCLE_BUTTON}>
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="content-card-body flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden [&>*]:shrink-0">
        <div className="flex shrink-0 flex-col items-center px-4 pb-3">
          {/* The group's avatar sits where the bot's mascot does (#977): the
              same top padding and box size, so the two headers line up. */}
          <div className="flex justify-center pt-5 pb-0">
            {/* M-20261207-033: whoever may rename the group sets its picture here */}
            <GroupPictureButton group={group} canEdit={canEdit} empty={members.length === 0} size={144}>
              <GroupAvatarStack members={members} size={144} picture={group.avatarUrl} />
            </GroupPictureButton>
          </div>
          {/* As on a bot: the name is edited where it shows (its owner),
              and the (i) beside it reveals the group instructions. */}
          {/* Same row as the bot's name (BotSettingsDialog): the name shrinks
              with an ellipsis inside the panel's px-4, the (i) stays in. */}
          <div data-group-panel-title-row="" className="-mt-1 flex w-full min-w-0 max-w-full items-center justify-center gap-1 text-[17px] font-medium leading-[22px] text-ink">
            <InlineEditableText
              id="group-panel-title"
              value={group.name}
              required
              maxLength={100}
              ariaLabel={t("botPanel.name.edit")}
              onSave={canEdit ? saveName : undefined}
              className="min-w-0 shrink gap-0 px-0.5 text-[17px] font-medium leading-[22px] text-ink [&>svg]:absolute [&>svg]:-left-3.5"
            />
            <DescriptionInfo
              value={group.bulletin}
              label={t("groupPanel.instructions")}
              emptyText={t("groupPanel.instructionsEmpty")}
              placeholder={t("groupPanel.instructionsPlaceholder")}
              onSave={canEdit ? (next) => dispatch({ type: "patchGroup", groupId: group.id, patch: { bulletin: next } }) : undefined}
            />
          </div>
          <span className="mt-0.5 max-w-full truncate text-[12.5px] leading-4 text-ink-secondary">
            {members.length === 1 ? t("groupPanel.botOne") : t("groupPanel.botMany", { count: members.length })}
          </span>
          <div
            role="tablist"
            aria-label={t("groupPanel.tabsAria")}
            onKeyDown={(event) => {
              const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
              if (!step) return;
              event.preventDefault();
              const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]!;
              setTab(next);
              event.currentTarget.querySelector<HTMLElement>(`[data-panel-tab="${next}"]`)?.focus();
            }}
            className="mt-4 flex max-w-full items-center justify-center gap-1"
          >
            <TabIndicatorGroup>
            {tabs.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                data-panel-tab={id}
                aria-selected={tab === id}
                tabIndex={tab === id ? 0 : -1}
                onClick={() => setTab(id)}
                className={cn(
                  // The bot panel's tab pill (BotSettingsDialog tabList).
                  "relative rounded-full px-3 py-[3px] text-[14px] font-normal leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
                  tab === id ? "text-ink" : "text-ink-secondary hover:text-ink",
                )}
              >
                {tab === id && <TabIndicator className="bg-raised" />}
                <span className="relative">{tabLabel(id)}</span>
              </button>
            ))}
            </TabIndicatorGroup>
          </div>
        </div>

        {readOnlyNote && (
          <p role="note" className="mx-4 mb-3 rounded-xl border-[0.5px] border-border bg-elevated px-3.5 py-2.5 text-[12.5px] text-ink-secondary">{t("groupPanel.ownerOnly")}</p>
        )}

        {tab === "details" && (
          <GroupDetailsTab group={group} members={members} ownBots={ownBots} leadBotId={leadBotId} canEdit={canEdit} canAddBot={canAddBot} onOpenTab={setTab} />
        )}

        {tab === "members" && (
          <div data-group-members="" className="flex flex-col gap-6 px-4 pb-6 pt-2">
            {roster}
            {/* #3690: what a group costs, said where its bots are listed,
                never as a banner above the chat (JC 2026-11-08). */}
            {showsGroupCostNotice(group) && (
              <p data-group-cost-hint="" className="-mt-3 px-1 text-[12px] leading-[17px] text-ink-secondary">{t("chat.notice.groupCost")}</p>
            )}
            {onLeave && (
              <button
                type="button"
                data-leave-group=""
                onClick={onLeave}
                className="self-start rounded-lg px-3 py-2 text-[13px] text-danger hover:bg-hover"
              >
                {t("groupPanel.leave")}
              </button>
            )}
            {showAdvanced && (
              <AdvancedDisclosure groupId={group.id}>
                {advanced}
                {/* #1137: who pays for the replies of the viewer's own bots here */}
                <GroupBotPayers group={group} />
              </AdvancedDisclosure>
            )}
          </div>
        )}

        {tab === "instructions" && (
          <div className="flex flex-col gap-2 px-4 pb-6 pt-2">
            {/* As a Settings group: the grey heading outside the editor, the
                longer explanation behind its (?) */}
            <div className="flex min-w-0 items-center gap-1.5 px-1">
              <label id={`group-bulletin-label-${group.id}`} htmlFor={`group-bulletin-${group.id}`} className="text-[13px] leading-[18px] text-ink-secondary">{t("groupPanel.instructions")}</label>
              <HelpTip label={t("settings.moreAbout", { title: t("groupPanel.instructions") })}>{t("groupPanel.instructionsDetail")}</HelpTip>
            </div>
            <MarkdownEditor
              id={`group-bulletin-${group.id}`}
              ariaLabelledBy={`group-bulletin-label-${group.id}`}
              value={bulletin}
              readOnly={!canEdit}
              onChange={setBulletin}
              onBlur={saveBulletin}
              minHeight={220}
              dataField="group-instructions"
              placeholder={t("groupPanel.instructionsPlaceholder")}
            />
          </div>
        )}

        {tab === "memory" && <GroupMemoryTab groupId={group.id} />}

        {tab === "library" && <GroupLibraryTab group={group} />}

        {tab === "computer" && <GroupComputerTab bots={computerBots} leadBotId={leadBotId} />}
      </div>
    </aside>
  );
}
