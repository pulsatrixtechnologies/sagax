import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { desktopAppVersion } from "@/lib/app-links";
import { bundledVersions } from "@/lib/bundled-release-notes";
import { useSkinAccentBlack, useSkinRead } from "@/lib/color-scheme";
import { RESPONSE_FONT_SKINS } from "@/lib/fonts";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { hasDesktopShellPreferences, usageMenuBarChoice } from "@/lib/desktop-shell-preferences";
import { t } from "@/lib/i18n";
import { compareVersions } from "@/lib/release-notes";
import { StatusDot } from "../StatusDot";

// Keep the introduction fixed when cutting the next release.
export const additions = {
  // The unified theme and layout picker replaces the separate preset controls.
  interfacePresets: { since: "0.8.214", section: "general" },
  messageBar: { since: "0.8.214", section: "general" },
  menuBarIcon: { since: "0.8.214", section: "general" },
  chatAccent: { since: "0.8.213", section: "general" },
  responseFont: { since: "0.8.213", section: "general" },
};
type Id = keyof typeof additions;
const ids = Object.keys(additions) as Id[];
const versions = bundledVersions();

export function validSince(since: string, installed: string) {
  return /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(since) && compareVersions(since, installed) <= 0;
}

export function recent(since: string, installed: string) {
  return since === installed || since === versions.find(v => compareVersions(v, installed) < 0);
}

const eventName = "sagax-settings-seen";
function subscribe(listener: () => void) {
  window.addEventListener(eventName, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(eventName, listener);
    window.removeEventListener("storage", listener);
  };
}

function read(key: string) {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}

function flush(key: string, pending: Set<Id>) {
  if (!pending.size) return;
  const seen = new Set(read(key).split(",").filter(Boolean));
  for (const id of pending) seen.add(id);
  try { localStorage.setItem(key, [...seen].join(",")); } catch { return; }
  pending.clear();
  window.dispatchEvent(new Event(eventName));
}

const News = createContext<{ unread: Id[]; mark: (id: Id) => void }>({ unread: [], mark: () => {} });
const offersFont = () => typeof document !== "undefined" && RESPONSE_FONT_SKINS.includes(document.documentElement.dataset.skin ?? "");

export function offersUsageMenuBar() {
  const shell = typeof window === "undefined" ? undefined : window.ogb;
  return hasDesktopShellPreferences() && !!shell?.usageTray && (shell.platform === "darwin" || shell.platform === "win32");
}

export function SettingsNews({ person, page, children }: { person?: string | null; page: string; children?: ReactNode }) {
  const key = "sagax.settingsSeen.v1." + (person || "local-owner");
  const seen = useSyncExternalStore(subscribe, () => read(key), () => "").split(",");
  const font = useSkinRead(offersFont);
  const accent = useSkinAccentBlack();
  const layout = interfaceLayoutChoice.use();
  const usageShown = usageMenuBarChoice.use() === "true";
  const version = desktopAppVersion();
  const unread = ids.filter(id => !seen.includes(id) && recent(additions[id].since, version)
    && (id !== "messageBar" || layout === "sagax")
    && (id !== "menuBarIcon" || (usageShown && offersUsageMenuBar()))
    && (id !== "responseFont" || font) && (id !== "chatAccent" || accent !== null));
  // The page owns the dwell, even if a fold or search unmounts a row.
  const visit = useMemo(() => {
    const pending = new Set<Id>();
    return { mark: (id: Id) => { pending.add(id); }, close: () => flush(key, pending) };
  }, [key, page]);
  useEffect(() => visit.close, [visit]);
  return <News.Provider value={{ unread, mark: visit.mark }}>{children}</News.Provider>;
}

export function useSettingChanged() {
  return useContext(News).mark;
}

export function SettingsDot({ section, item, trailing }: { section?: string; item?: Id; trailing?: boolean }) {
  const { unread } = useContext(News);
  if (!unread.some(id => (!section || additions[id].section === section) && (!item || id === item))) return null;
  return <StatusDot tone="accent" label={t("sidebar.new")} sizeClassName="size-2" className={`ml-1 inline-block shrink-0 border-0 bg-[var(--news-mark,var(--identity-blue,var(--color-unread)))] ${trailing ? "order-last" : ""}`} />;
}

function watch(node: HTMLElement, mark: () => void) {
  let timer: number | undefined;
  const stop = () => window.clearTimeout(timer);
  const observer = new IntersectionObserver(([entry]) => {
    stop();
    if (entry?.isIntersecting && !document.hidden) timer = window.setTimeout(mark, 1000);
  });
  const restart = () => {
    stop();
    observer.disconnect();
    if (!document.hidden) observer.observe(node);
  };
  restart();
  document.addEventListener("visibilitychange", restart);
  return () => {
    stop();
    observer.disconnect();
    document.removeEventListener("visibilitychange", restart);
  };
}

export function SettingBadge({ id }: { id: Id }) {
  const { unread, mark } = useContext(News);
  const ref = useRef<HTMLSpanElement>(null);
  const shown = unread.includes(id);
  useEffect(() => {
    if (!shown || !ref.current || typeof IntersectionObserver === "undefined") return;
    const row = ref.current.closest<HTMLElement>("[data-settings-row]")
      ?? ref.current.closest("[data-settings-group]")?.querySelector<HTMLElement>("[data-settings-row]");
    return watch(row ?? ref.current, () => mark(id));
  }, [shown, id, mark]);
  if (!shown) return null;
  const label = t("sidebar.new");
  return <span ref={ref} data-setting-new={id} aria-label={label} role="img"
    className="ml-1.5 inline-block rounded-full bg-[var(--news-mark,color-mix(in_srgb,var(--identity-blue,var(--color-unread))_78%,black))] px-2 align-middle text-[11px] font-semibold leading-[18px] text-[var(--news-mark-ink,white)]">{label}</span>;
}
