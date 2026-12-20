import { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Bot, ChevronDown, MessageCircle, Monitor, PanelLeft, SlidersHorizontal, Type } from "lucide-react";
import { ConfirmProvider } from "../components/ConfirmProvider";
import { CompactRow, PillSelect, SETTINGS_CARD_SURFACE } from "../components/SettingsPrimitives";
import { AppearanceSettings, AppearanceThemeRows } from "../components/settings/AppearanceSettings";
import { StoreProvider } from "../state/store";
import { loadLocale, t } from "../lib/i18n";
import { chooseSkin } from "../lib/skins";
import { useInterfaceLayout } from "../lib/interface-layout";
import { useShowThreadsChoice } from "../lib/thread-preferences";
import { botReplyBubbles } from "../lib/bot-reply-bubbles";
import { usagePillInBar } from "../lib/usage-pill-preferences";
import { usageMenuBarChoice } from "../lib/desktop-shell-preferences";
import { sidebarBotThreads } from "../lib/sidebar-bot-threads";
import { personalizeEntry } from "../lib/personalize-preferences";
import { localeChoices } from "../locales";
import "../styles.css";

const query = new URLSearchParams(location.search);
const view = query.get("view") ?? "a";
chooseSkin(query.get("scheme") === "dark" ? "pulsatrix" : "pulsatrix-light", false);
await loadLocale("fr");

const look = "interfacePresets skinMode skinVariant-color skinDepth skinVariant-duo skinVariant-ambiance skinVariant-edition botAccent skinTexture backgroundEffects appIcon";
const messages = "chatWidth conversationHeader chatAccent botReplyBubbles botBubbleAccent followUpSuggestions personalize.composerSuggestions threadsView freshTopic streamReplies";
const input = "composerBottomSpace messageBarLayout personalize.lightModelMenu usagePillInBar usagePillPlacement usagePillShape.messageBar contextIndicator";
const sidebar = "sidebarDensity primaryBotStyle personalize.hideSidebarAvatars keepAvatarOnFailure personalize.projects sidebarBotThreads personWorkThreads sidebarHiddenFold sidebarLogo routinesBadge";
const type = "font responseFont textSize highContrast reduceMotion language";
const bots = "botPanelHeadAlign personalize.sidePanelLibrary allHistory botPanelLayout";
const system = "accountMenuAbove usagePillShape.accountMenu usageMenuBar usagePillShape.menuBar toolCalls";
type Group = [string, string, string, typeof Monitor];
const tasks: Group[] = [
  ["L’apparence générale", "Choisis un style pour toute l’app, puis ajuste ses couleurs.", look, Monitor],
  ["La conversation", "Décide comment lire les réponses et composer tes messages.", messages+" "+input, MessageCircle],
  ["La barre latérale", "Choisis les raccourcis et les détails à garder sous les yeux.", sidebar, PanelLeft],
  ["Le texte et la taille", "Adapte la lecture, le contraste et les animations à tes besoins.", type, Type],
  ["Les bots et mascottes", "Place la mascotte et organise le panneau de chaque bot.", bots, Bot],
  ["Avancé", "Règle le menu du compte, les indicateurs d’utilisation et les détails techniques.", system, SlidersHorizontal],
];
const frequent = "interfacePresets skinMode textSize font";
const priority: Group[] = [
  ["Les essentiels", "Choisis ton apparence et règle la lisibilité du texte.", frequent, Monitor],
  ...tasks.map(([title, hint, ids, icon]): Group => [
    title === tasks[0][0] ? "Couleurs et fond" : title, hint,
    ids.split(" ").filter(id => !frequent.split(" ").includes(id)).join(" "), icon,
  ]),
];
const zones: Group[] = [
  ["Toute la fenêtre", "Ajuste les couleurs, la langue et le texte dans toute l’app.", look+" "+type, Monitor],
  ["Colonne de gauche", "Organise tes listes et le menu du compte.", sidebar+" accountMenuAbove usagePillShape.accountMenu", PanelLeft],
  ["Fil de discussion", "Choisis ce qui apparaît entre les messages.", messages+" toolCalls", MessageCircle],
  ["Barre de message", "Place les boutons et les indicateurs autour du champ de saisie.", input, Type],
  ["Panneau de droite", "Organise la fiche du bot et ses onglets.", bots, Bot],
  ["Barre système", "Personnalise l’indicateur d’utilisation du bureau.", "usageMenuBar usagePillShape.menuBar", Monitor],
];
const frames = [[2,5,56,32],[2,5,14,32],[18,7,26,21],[18,30,26,6],[46,5,12,32],[1,0,58,4]];
function MapIcon({index}:{index:number}) {
  const [x,y,width,height] = frames[index];
  return <svg width="54" height="38" viewBox="0 0 60 40" aria-hidden="true">
    <path d="M2 5H58V37H2Z M16 5V37 M46 5V37 M18 30H44 M21 13H36 M27 19H41" fill="none" stroke="currentColor" opacity=".5"/>
    <rect {...{x,y,width,height}} rx="2" className="fill-accent/30 stroke-accent-text" strokeWidth="2"/>
  </svg>;
}

// Keep the app's React tree mounted. Only the gallery changes visual order.
function Study() {
  const [selected, select] = useState(0);
  const [more, expand] = useState(false);
  const { id: layout, left } = useInterfaceLayout();
  const threads = useShowThreadsChoice();
  const automatic = sidebarBotThreads.use() === "on";
  const avatars = personalizeEntry("hideSidebarAvatars").choice.use() === "off";
  const bubbles = botReplyBubbles.use() === "on";
  const usage = usagePillInBar.use() === "on";
  const tray = Boolean(window.ogb?.usageTray && window.ogb.shellPreferences && ["darwin","win32"].includes(window.ogb.platform ?? ""));
  const trayOn = usageMenuBarChoice.use() === "true";
  const groups = view === "b" ? priority : view === "c" ? zones.slice(0,tray ? 6 : 5) : tasks;
  const [title,hint,ids] = groups[selected];
  const excluded = new Set([
    ...(!bubbles ? ["botBubbleAccent"] : []),
    ...(!avatars ? ["keepAvatarOnFailure"] : []),
    ...(!usage ? ["usagePillPlacement","usagePillShape.messageBar"] : []),
    ...(!tray || !trayOn ? ["usagePillShape.menuBar"] : []),
    ...(!threads || automatic ? ["personWorkThreads"] : []),
    ...(["dots","duet"].includes(layout) ? ["conversationHeader"] : []),
    ...(["claude","dots"].includes(layout) ? ["threadsView","freshTopic"] : []),
    ...(left !== "bots" ? sidebar.split(" ").filter(id => id !== "personalize.projects") : []),
    ...(["duet","grok"].includes(layout) ? ["personalize.lightModelMenu"] : []),
  ]);
  useLayoutEffect(() => {
    if (view !== "before") document.querySelector<HTMLButtonElement>('[data-settings-row="themeCustomize"] button[aria-expanded=false]')?.click();
  }, []);
  const rows = ids.split(" ").filter(id => !excluded.has(id));
  const language = <CompactRow label={t("settings.language.title")} rowId="language">
    <PillSelect value="fr" ariaLabel={t("settings.language.aria")} onChange={()=>{}} options={localeChoices.map(({code,label})=>({value:code,label}))}/>
  </CompactRow>;
  const content = <><AppearanceThemeRows/>{language}<AppearanceSettings/></>;
  if (view === "before") return <main className="mx-auto flex h-screen max-w-[820px] flex-col gap-4 overflow-auto py-8">{content}</main>;
  return <main className="mx-auto grid h-screen max-w-[1140px] grid-cols-[252px_1fr] gap-10 py-10">
    <nav aria-label="Apparence" className="border-r border-hairline pr-5">
      <p className="px-3 text-[13px] text-ink-secondary">Réglages / Général</p>
      <h1 className="mb-7 px-3 pt-1 text-2xl font-semibold">Apparence</h1>
      {groups.map(([label,,,Icon],index) => {

        return <div key={label}>
          {view==="b" && index===1 && <button aria-expanded={more} onClick={()=>{expand(!more);select(0)}} className="mt-4 flex w-full items-center justify-between px-3 py-3 text-sm text-ink-secondary">Plus de réglages <ChevronDown size={16} className={more?"rotate-180":""}/></button>}
          {(view!=="b" || !index || more) && <button data-tab={index} aria-current={selected===index} onClick={()=>{select(index);document.querySelector("article")?.scrollTo(0,0)}} className="mb-1 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[14px] hover:bg-hover aria-[current=true]:bg-selected">
            {view==="c"?<MapIcon index={index}/>:<Icon size={17}/>}{label}
          </button>}
        </div>
      })}
    </nav>
    <article className="min-w-0 overflow-auto px-1">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mb-5 mt-1 text-sm text-ink-secondary">{hint}</p>
      <div className={SETTINGS_CARD_SURFACE} id="study" data-settings-surface="">{content}</div>
    </article>
    <style>{`
      #study :is([data-settings-card],section,[data-settings-surface],[data-settings-row=themeCustomize],[data-settings-row=themeCustomize] [data-settings-below], [data-settings-card="appearance.skin"] > div:not([data-settings-row]), [data-settings-row=themeCustomize] [data-settings-below] div:not([data-settings-row]):has([data-settings-row])) {display:contents}
      #study section > div:has(h3), #study [data-settings-row=themeCustomize] > div:first-child {display:none}
      #study [data-settings-row]:not([data-settings-row=themeCustomize],[data-settings-row=backgroundEffects] *,[data-settings-row=botPanelLayout] *,[data-settings-row=messageBarLayout] *,[data-settings-row=sidebarHiddenFold] *,[data-settings-row=appIcon] *) {display:none}
      #study [data-settings-row=interfacePresets] > div {display:contents}
      #study [data-skin-grid] {grid-template-columns:repeat(3,1fr)}
      #study [data-layout-item=usage] [data-layout-eye] {display:none}
      ${rows.map((id,i)=>`#study [data-settings-row="${id}"] {display:${id==="interfacePresets"?"contents":id==="backgroundEffects"?"block":"flex"} !important;order:${i};border-bottom:1px solid var(--settings-card-line)}`).join("\n")}
      #study [data-skin-grid], #study [data-skin-grid] + p {order:-1}
      #study [data-settings-rowkind=described] {flex-direction:column;align-items:stretch}
      #study [data-settings-row=usagePillPlacement] button {max-width:100%}
      ${rows.includes("skinVariant-color") && !rows.includes("interfacePresets") ? `
        #study [data-settings-row=interfacePresets] {display:contents !important}
        #study [data-skin-grid], #study [data-skin-grid] + p {display:none}
      ` : ""}
    `}</style>
  </main>;
}
createRoot(document.getElementById("root")!).render(<StoreProvider><ConfirmProvider><div data-settings-window="" className="bg-app text-ink"><Study/></div></ConfirmProvider></StoreProvider>);
