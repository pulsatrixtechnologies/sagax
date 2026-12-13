/** Headless gallery for the quiet desktop additions. Invented names only.
 * ?view=login|desk|reload|engines|filter&shot=before|after&skin=&lang= */
import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { applySettingsSearch, clearSettingsSearch } from "../lib/settings-search";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
const view = params.get("view") ?? "login";
const after = params.get("shot") !== "before";
const fr = lang.toLowerCase().startsWith("fr");

const beforeLogin = fr
  ? "Ton choix sur ce Mac. Sagax ne démarre pas à l'ouverture de session tant que tu ne l'actives pas."
  : "Your choice on this Mac. Sagax does not start at sign-in until you turn this on.";

function Row({ label, help, on }: { label: string; help?: string; on?: boolean }) {
  return (
    <div className="rounded-xl border border-hairline bg-panel px-4 py-3" data-settings-row="">
      <div className="flex items-center justify-between gap-3">
        <div className="text-[14px] text-ink">{label}</div>
        {on !== undefined && <span className="text-[12px] text-ink-secondary">{on ? (fr ? "Allumé" : "On") : (fr ? "Éteint" : "Off")}</span>}
      </div>
      {help && <p className="mt-1 text-[12px] leading-relaxed text-ink-secondary">{help}</p>}
    </div>
  );
}

function Login() {
  return (
    <section data-quiet-view="login">
      <Row label={t("openAtLogin.setting")} on={after} help={after ? t("openAtLogin.settingHelp") : beforeLogin} />
    </section>
  );
}

function Desk() {
  return (
    <section data-quiet-view="desk">
      <p className="mb-3 text-[13px] text-ink-secondary">Ada</p>
      {after ? (
        <div data-settings-row="" data-settings-changed="">
          <Row label={t("botPanel.access.keepDeskAwake")} on help={t("botPanel.access.keepDeskAwakeHelp")} />
        </div>
      ) : (
        <Row label={t("botPanel.access.startVps")} on={false} help={t("botPanel.access.startVpsHelp")} />
      )}
    </section>
  );
}

function Reload() {
  const items = after
    ? ["Settings…", "Open settings file", "Reload settings"]
    : ["Settings…"];
  return (
    <section data-quiet-view="reload">
      <ul className="mb-3 overflow-hidden rounded-xl border border-hairline bg-panel">
        {items.map((label) => (
          <li key={label} className="border-b border-hairline px-4 py-2 text-[13px] last:border-b-0">{label}</li>
        ))}
      </ul>
      {after && (
        <p data-settings-reload-dialog="" className="rounded-xl border border-hairline bg-panel px-4 py-3 text-[13px]">
          {fr ? "Réglages rechargés." : "Settings reloaded."}
        </p>
      )}
    </section>
  );
}

function Engines() {
  return (
    <section data-quiet-view="engines" className="flex flex-col gap-3">
      <div className="rounded-xl border border-hairline bg-panel px-4 py-3">
        <div className="text-[14px]">Claude</div>
        <button type="button" className="mt-2 text-[12px] text-ink-secondary">{t("engines.updateClaude")}</button>
      </div>
      <div className="rounded-xl border border-hairline bg-panel px-4 py-3">
        <div className="text-[14px]">Ada tool</div>
        <p className="text-[12px] text-ink-secondary">1.2.0</p>
        {after && (
          <button type="button" data-cli-tool-update="" className="mt-2 text-[12px] text-ink-secondary">{t("engines.cliUpdateOffered")}</button>
        )}
      </div>
    </section>
  );
}

const filterBot = { keepDesktopRunning: true, autoStartVps: true };
const filterDefaults = {};

function Filter() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pane = ref.current;
    if (!pane) return;
    if (after) applySettingsSearch(pane, "", { changedOnly: true, bot: filterBot, defaults: filterDefaults });
    else clearSettingsSearch(pane);
  }, []);
  return (
    <section data-quiet-view="filter">
      <div className="mb-3 flex items-center gap-2 rounded-xl border border-hairline bg-panel px-3 py-2">
        <span className="text-[13px] text-ink-secondary">{t("settings.search")}</span>
        {after && (
          <span data-settings-changed-only="" aria-pressed="true" className="rounded-full bg-selected px-2.5 py-1 text-[12px]">
            {t("settings.changedOnly")}
          </span>
        )}
      </div>
      <div ref={ref} className="flex flex-col gap-2">
        <div data-settings-row="theme" className="rounded-xl border border-hairline bg-panel px-4 py-3 text-[14px]">{fr ? "Thème" : "Theme"}</div>
        <div data-settings-row="keepDesktopRunning" className="rounded-xl border border-hairline bg-panel px-4 py-3 text-[14px]">{t("botPanel.access.keepDeskAwake")}</div>
        <div data-settings-row="autoStartVps" className="rounded-xl border border-hairline bg-panel px-4 py-3 text-[14px]">{t("botPanel.access.startVps")}</div>
      </div>
    </section>
  );
}

const views = { login: Login, desk: Desk, reload: Reload, engines: Engines, filter: Filter };
const Shown = views[view as keyof typeof views] ?? Login;

createRoot(document.getElementById("root")!).render(
  <main data-gallery-ready="1" data-quiet-desktop="" className="min-h-screen bg-app p-8 text-ink">
    <div className="mx-auto flex max-w-lg flex-col gap-4">
      <Shown />
    </div>
  </main>,
);
