/** Isolated gallery of My profile's shared blocks (#6131), for headless captures beside the approved mock-up
 * (version 12): the frame (top bar with the round back, the person's pill and the round close), the title row with
 * its one filled primary action, the toolbar (segment, search, "⋯" with its fields, items and switch), the section
 * cards with their "Open" pill and rows, a row's "⋯", and the dashed empty state; the banner shared with the bot page.
 * Fictional data only. Not shipped in the app. Captured by scripts/capture/my-profile.mjs.
 * ?view=blocks|empty|banner &menu=toolbar|primary (opens that menu; a row's "⋯" opens from a click) &skin=<id> &lang=<code> */
import { StrictMode, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Brain, CalendarClock, ChevronRight, Coffee, Monitor, Pin, Plus, RotateCw, Webhook, X, Zap } from "lucide-react";

import { botBannerProfile } from "../../shared/bot-banner";
import {
  PAGE_MENU_IN_PAGE, PAGE_PRIMARY_BUTTON, PAGE_PRIMARY_SMALL_BUTTON, PAGE_SELECT, PageBody, PageEmpty, PageHeader, PageMenu, PageMenuField,
  PageMenuItem, PageMenuSeparator, PageMenuSwitch, PageSearch, PageSection, PageSegment, RowMenu, useDismissMenus,
} from "../components/content-page";
import { ProfileFrame } from "../components/my-profile/ProfileFrame";
import { ProfileBanner } from "../components/ProfileBanner";
import { CardRow, ProfileCard, ProfileCardLink } from "../components/profile-card";
import { profileBannerColors } from "../lib/profile-banner";
import { activeLocale, loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, initialState, type AppState } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const fr = activeLocale().startsWith("fr");
const view = params.get("view") ?? "blocks";
const openMenu = params.get("menu");

/** The demo's words, in the gallery's two languages (fictional content, not the app's catalog). */
const W = fr ? {
  routines: "Routines", routinesSub: "Le travail planifié de tes bots", running: "1 en cours", newRoutine: "Nouvelle routine",
  task: "Tâche planifiée", taskLine: "Demande à un bot de faire quelque chose plus tard.", call: "Appel planifié", callLine: "Réunit des bots à une heure fixe.",
  webhook: "Webhook", webhookLine: "Lance une tâche quand une autre app envoie un événement.",
  list: "Liste", calendar: "Calendrier", logs: "Journal", logsBadge: "1 exécution échouée", search: "Rechercher", more: "Plus",
  whose: "Les routines de qui", mine: "Les miennes", myTeams: "Mes équipes", status: "État", anyStatus: "Tout état", paused: "En pause",
  groupBy: "Regrouper par", nextRun: "Prochaine exécution", clear: "Effacer les filtres", webhooks: "Webhooks", awake: "Garder cet ordinateur éveillé pour les routines",
  today: "Aujourd'hui", morning: "Briefing du matin", morningLine: "En semaine, 8 h 00 · Ada · Rapports", ran: "exécutée à 8 h 00",
  midday: "Vérification de midi", middayLine: "En semaine, 12 h 00 · Ada", runningNow: "en cours",
  runNow: "Exécuter maintenant", pause: "Mettre en pause", open: "Ouvrir", rename: "Renommer", duplicate: "Dupliquer", remove: "Supprimer",
  memory: "Mémoire", memoryLink: "128 notes · Ouvrir", proposals: "2 propositions à revoir", proposalsLine: "Nimbus suggère « Préférer les résumés courts »",
  checklist: "Liste de vérification de version", checklistLine: "Épinglée · mémoire d'Ada · modifiée il y a 2 h",
  computers: "Mes ordinateurs", computersLink: "5 ordinateurs · Ouvrir", thisComputer: "Cet ordinateur", thisComputerLine: "Ordinateur · Cet appareil", online: "En ligne",
  calls: "Appels planifiés", emptyTitle: "Aucun horaire pour l'instant.", emptyLine: "Une routine demande à un bot de faire quelque chose plus tard, ou chaque jour.",
  noMatch: "Aucune routine ne correspond.", noMatchLine: "Efface la recherche ou les filtres sous ⋯.", profile: "Mon profil",
} : {
  routines: "Routines", routinesSub: "Your bots' scheduled work", running: "1 running", newRoutine: "New routine",
  task: "Scheduled task", taskLine: "Ask a bot to do something later.", call: "Scheduled call", callLine: "Bring bots together at a set time.",
  webhook: "Webhook", webhookLine: "Start a task when another app sends an event.",
  list: "List", calendar: "Calendar", logs: "Run logs", logsBadge: "1 failed run", search: "Search", more: "More",
  whose: "Whose routines to show", mine: "Mine", myTeams: "My teams", status: "Status", anyStatus: "Any status", paused: "Paused",
  groupBy: "Group by", nextRun: "Next run (Today, Later)", clear: "Clear filters", webhooks: "Webhooks", awake: "Keep this computer awake for routines",
  today: "Today", morning: "Morning brief", morningLine: "Weekdays, 8:00 · Ada · Reports", ran: "ran 8:00",
  midday: "Midday check", middayLine: "Weekdays, 12:00 · Ada", runningNow: "running",
  runNow: "Run now", pause: "Pause", open: "Open", rename: "Rename", duplicate: "Duplicate", remove: "Delete",
  memory: "Memory", memoryLink: "128 notes · Open", proposals: "2 proposals to review", proposalsLine: "Nimbus suggests “Prefer short summaries”",
  checklist: "Release checklist", checklistLine: "Pinned · Ada's memory · changed 2 h ago",
  computers: "My computers", computersLink: "5 computers · Open", thisComputer: "This computer", thisComputerLine: "Computer · This device", online: "Online now",
  calls: "Scheduled calls", emptyTitle: "No schedules yet.", emptyLine: "A routine asks a bot to do something later, or every day.",
  noMatch: "No routine matches.", noMatchLine: "Clear the search or the filters under ⋯.", profile: "My profile",
};

const state: AppState = {
  ...initialState,
  config: {
    ...initialState.config,
    profile: { name: "Sam Rivera", email: "sam@example.com" },
    viewer: { principalId: "pr_viewer", name: "Sam Rivera" },
  } as unknown as AppState["config"],
};
const value = { state, dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

/** "+ New routine": the one primary action, a menu of three kinds. */
function NewRoutine() {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (openMenu === "primary") ref.current?.setAttribute("open", ""); }, []);
  const kind = (icon: ReactNode, title: string, line: string) => (
    <button type="button" role="menuitem" className="flex w-full items-start gap-2 rounded-[10px] px-2 py-1.5 text-left hover:bg-menu-hover">
      <span className="mt-0.5 text-ink-secondary">{icon}</span>
      <span className="flex min-w-0 flex-col"><span className="text-[14px] leading-5 text-ink">{title}</span><span className="text-[12px] leading-4 text-ink-secondary">{line}</span></span>
    </button>
  );
  return (
    <details ref={ref} data-gallery-new="" className="relative">
      <summary className={PAGE_PRIMARY_BUTTON}><Plus size={15} aria-hidden="true" />{W.newRoutine}</summary>
      <div role="menu" className={PAGE_MENU_IN_PAGE}>
        {kind(<CalendarClock size={16} />, W.task, W.taskLine)}
        {kind(<RotateCw size={16} />, W.call, W.callLine)}
        {kind(<Webhook size={16} />, W.webhook, W.webhookLine)}
      </div>
    </details>
  );
}

function Toolbar() {
  const [segment, setSegment] = useState<"list" | "calendar" | "logs">("list");
  const [query, setQuery] = useState("");
  const [awake, setAwake] = useState(true);
  const menu = useRef<HTMLDetailsElement>(null);
  useDismissMenus([menu]);
  useEffect(() => { if (openMenu === "toolbar") menu.current?.setAttribute("open", ""); }, []);
  return (
    <>
      <PageSegment label={W.routines} value={segment} onChange={setSegment}
        options={[{ value: "list", label: W.list }, { value: "calendar", label: W.calendar }, { value: "logs", label: W.logs, badge: 1, badgeLabel: W.logsBadge }]} />
      <PageSearch value={query} onChange={setQuery} placeholder={W.search} label={W.search} />
      <PageMenu name="gallery" menuRef={menu} label={W.more}>
        <PageMenuField label={W.whose}><select className={PAGE_SELECT}><option>{W.mine}</option><option>{W.myTeams}</option></select></PageMenuField>
        <PageMenuField label={W.status}><select className={PAGE_SELECT}><option>{W.anyStatus}</option><option>{W.paused}</option></select></PageMenuField>
        <PageMenuField label={W.groupBy}><select className={PAGE_SELECT}><option>{W.nextRun}</option></select></PageMenuField>
        <PageMenuItem icon={X} onClick={() => {}}>{W.clear}</PageMenuItem>
        <PageMenuSeparator />
        <PageMenuItem icon={Zap} trailing={<ChevronRight size={14} className="ml-auto text-ink-secondary" aria-hidden="true" />} onClick={() => {}}>{W.webhooks}</PageMenuItem>
        <PageMenuSwitch icon={Coffee} checked={awake} onChange={setAwake}>{W.awake}</PageMenuSwitch>
      </PageMenu>
    </>
  );
}

/** A routine row's "⋯" (RowMenu). */
function RoutineMenu({ name }: { name: string }) {
  return (
    <RowMenu kind="gallery-row" menu={{
      name,
      items: (close) => (
        <>
          <PageMenuItem icon={RotateCw} onClick={close}>{W.runNow}</PageMenuItem>
          <PageMenuItem icon={CalendarClock} onClick={close}>{W.pause}</PageMenuItem>
          <PageMenuItem icon={ChevronRight} onClick={close}>{W.open}</PageMenuItem>
          <PageMenuItem icon={Pin} onClick={close}>{W.rename}</PageMenuItem>
          <PageMenuItem icon={Plus} onClick={close}>{W.duplicate}</PageMenuItem>
          <PageMenuSeparator />
          <PageMenuItem icon={X} danger onClick={close}>{W.remove}</PageMenuItem>
        </>
      ),
    }} />
  );
}

function Cards({ empty }: { empty: boolean }) {
  if (empty) {
    return (
      <>
        <PageSection title={W.today}>
          <PageEmpty title={W.emptyTitle} action={<button type="button" className={PAGE_PRIMARY_SMALL_BUTTON}><Plus size={13} aria-hidden="true" />{W.newRoutine}</button>}>{W.emptyLine}</PageEmpty>
        </PageSection>
        <PageEmpty title={W.noMatch}>{W.noMatchLine}</PageEmpty>
      </>
    );
  }
  return (
    <>
      <ProfileCard title={W.today} groupId="gallery-today">
        <CardRow rowId="morning" icon={<CalendarClock />} label={W.morning} state={W.morningLine} onOpen={() => {}} meta={<span className="text-success">● {W.ran}</span>} action={<RoutineMenu name={W.morning} />} />
        <CardRow rowId="midday" icon={<CalendarClock />} label={W.midday} state={W.middayLine} onOpen={() => {}} meta={<span className="text-accent">● {W.runningNow}</span>} action={<RoutineMenu name={W.midday} />} />
      </ProfileCard>
      <ProfileCard title={W.memory} groupId="gallery-memory" accessory={<ProfileCardLink onClick={() => {}}>{W.memoryLink}</ProfileCardLink>}>
        <CardRow rowId="proposals" icon={<Brain />} label={W.proposals} state={W.proposalsLine} onOpen={() => {}} />
        <CardRow rowId="checklist" icon={<Pin />} label={W.checklist} state={W.checklistLine} onOpen={() => {}} action={<ChevronRight size={16} className="text-ink-secondary" aria-hidden="true" />} />
      </ProfileCard>
      <ProfileCard title={W.computers} groupId="gallery-computers" accessory={<ProfileCardLink onClick={() => {}}>{W.computersLink}</ProfileCardLink>}>
        <CardRow rowId="this" icon={<Monitor />} label={W.thisComputer} state={W.thisComputerLine} meta={<span className="text-success">● {W.online}</span>} />
      </ProfileCard>
      <PageSection title={W.calls}>
        <PageEmpty title={W.emptyTitle} action={<button type="button" className={PAGE_PRIMARY_SMALL_BUTTON}><Plus size={13} aria-hidden="true" />{W.newRoutine}</button>}>{W.emptyLine}</PageEmpty>
      </PageSection>
    </>
  );
}

function Gallery() {
  const subtitle = <>{W.routinesSub}{"\u00a0· "}<span className="whitespace-nowrap text-accent">● {W.running}</span></>;
  if (view === "banner") {
    // The profile itself: the shared banner (ProfileBanner, the bot page's drawing) in place of the top bar
    const hue = "#e9a23b";
    return (
      <ProfileFrame view="profile" label={W.profile} onBack={() => {}} onProfile={() => {}} onClose={() => {}}
        banner={<ProfileBanner data-gallery-banner="" profile={botBannerProfile({})} wash={profileBannerColors(hue, null)} accent={hue} reduceMotion heightClass="h-[150px]" />}>
        <div className="pt-3"><PageBody><Cards empty={false} /></PageBody></div>
      </ProfileFrame>
    );
  }
  return (
    <ProfileFrame view="routines" label={W.routines} backToProfile onBack={() => {}} onProfile={() => {}} onClose={() => {}}>
      <PageHeader name="gallery" icon={CalendarClock} title={W.routines} subtitle={subtitle} actions={<NewRoutine />} primary={<Toolbar />} />
      <PageBody data-gallery-body="">
        <Cards empty={view === "empty"} />
      </PageBody>
    </ProfileFrame>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BotEditorStore value={value}>
      <div data-gallery-my-profile={view} className="flex h-screen bg-app text-ink">
        {/* the app's content frame, so a skin's card treatment shows as in the app */}
        <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col">
          <Gallery />
        </div>
      </div>
    </BotEditorStore>
  </StrictMode>,
);
