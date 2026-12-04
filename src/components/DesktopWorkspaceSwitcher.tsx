import { useEffect, useState } from "react";
import { ChevronDown, Cloud, Laptop } from "lucide-react";
import { t } from "@/lib/i18n";

/** The dropdown is native: a remote workspace cannot choose a destination
 * itself or read the other workspaces saved on this computer. */
export function useDesktopWorkspace() {
  const bridge = window.ogb?.workspaces;
  const [current, setCurrent] = useState<{ local: boolean; name: string; origin?: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    void bridge?.state().then((state) => { if (alive) setCurrent(state); }).catch(() => {});
    return () => { alive = false; };
  }, [bridge]);
  const openMenu = () => {
    if (!bridge || open) return;
    setError("");
    setOpen(true);
    void bridge.menu().catch(() => setError(t("settings.thisComputer.menuError"))).finally(() => setOpen(false));
  };
  return { available: Boolean(bridge), current, open, error, openMenu };
}

/** Outside the desktop app there is nothing to switch. */
export function DesktopWorkspaceSwitcher() {
  const { available, current, open, error, openMenu } = useDesktopWorkspace();
  if (!available) return null;
  const name = current?.name ?? t("settings.servers.unnamed");
  const Icon = current?.local === false ? Cloud : Laptop;
  const title = current?.origin ? `${name} · ${current.origin}` : name;
  return <div className="py-1.5 px-3">
    <button type="button" aria-label={t("settings.thisComputer.switch", { name })} aria-haspopup="menu" aria-expanded={open}
      title={title}
      onClick={openMenu}
      className="flex w-full items-center gap-2 rounded-lg py-2 text-left text-[13px] font-medium text-ink hover:bg-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus px-2"
      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
      <Icon size={16} className="shrink-0 text-ink-secondary" />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <ChevronDown size={13} className="shrink-0 text-ink-secondary" />
    </button>
    {error && <p role="alert" className="mt-1 text-[11px] text-danger">{error}</p>}
  </div>;
}
