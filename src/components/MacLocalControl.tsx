import { useEffect, useState, useSyncExternalStore } from "react";
import { AlertTriangle, ChevronDown, Loader2, Shield } from "lucide-react";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { macCuaPermissionMessage, missingMacCuaPermissions } from "@/lib/mac-cua-permissions";
import { MacCuaRecoveryActions } from "./MacCuaRecoveryActions";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { readableError } from "@/lib/plain-error";

let hiddenUntilRelaunch = false;
const hiddenListeners = new Set<() => void>();
const subscribeHidden = (listener: () => void) => {
  hiddenListeners.add(listener);
  return () => {
    hiddenListeners.delete(listener);
  };
};
const readHidden = () => hiddenUntilRelaunch;

export function hideMacLocalControlUntilRelaunch() {
  hiddenUntilRelaunch = true;
  for (const listener of hiddenListeners) listener();
}

export async function openMacControlSettings(
  open: (pane: "accessibility" | "screen") => Promise<void> | undefined = (pane) =>
    window.ogb?.permOpenSettings?.(pane),
) {
  await open("accessibility");
  if (hiddenUntilRelaunch) return;
  await open("screen");
}

export function MacLocalControl() {
  const { capabilities } = useDesktopCapabilities();
  const hidden = useSyncExternalStore(subscribeHidden, readHidden, readHidden);
  const reason = capabilities.localComputer.available ? null : capabilities.localComputer.message;
  const permissionMessage = macCuaPermissionMessage(missingMacCuaPermissions(reason));
  const [pending, setPending] = useState(false);
  const [awaitingGrant, setAwaitingGrant] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const retry = async () => {
    setPending(true);
    setError(null);
    try {
      await window.ogb?.localControl?.retry();
    } catch (reason) {
      setError(readableError(reason));
    } finally {
      setPending(false);
    }
  };

  const openSettings = async () => {
    setError(null);
    setAwaitingGrant(true);
    try {
      await openMacControlSettings();
    } catch (reason) {
      setAwaitingGrant(false);
      setError(readableError(reason));
    }
  };

  useEffect(() => {
    if (!awaitingGrant || hidden) return;
    let used = false;
    const onFocus = () => {
      if (used) return;
      if (document.visibilityState !== "visible") return;
      used = true;
      setAwaitingGrant(false);
      void retry();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [awaitingGrant, hidden]);

  if (capabilities.host.platform !== "darwin" || capabilities.localComputer.reasonCode === "remote-server") return null;
  if (capabilities.localComputer.available || hidden) return null;

  return (
    <section className="mt-4 overflow-hidden rounded-xl border border-hairline/40">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left"
      >
        <Shield size={15} className="shrink-0 text-ink-secondary" />
        <span className="min-w-0 flex-1 text-[13px] font-medium text-ink-secondary">{t("settings.mac.allow")}</span>
        <ChevronDown size={16} className={cn("shrink-0 text-ink-secondary transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="px-4 pb-4">
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] leading-relaxed text-ink-secondary">
            {permissionMessage ?? t("computer.mac.permission.generic")}
          </p>
          {reason && <details className="mt-2 text-[12px] text-ink-secondary"><summary className="cursor-pointer">{t("computer.mac.permission.driverDetail")}</summary><p className="mt-1 break-words">{reason}</p></details>}
          {error && (
            <div className="mt-2 flex gap-1.5 text-[12px] text-danger">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {permissionMessage && reason && <MacCuaRecoveryActions reason={reason} />}
            {!permissionMessage && (
              <button
                type="button"
                onClick={() => void openSettings()}
                disabled={pending}
                className="inline-flex items-center gap-1.5 rounded-lg border border-hairline/50 bg-panel px-3 py-1.5 text-[12.5px] font-medium text-ink-secondary hover:bg-raised hover:text-ink disabled:opacity-50"
              >
                {t("settings.mac.open")}
              </button>
            )}
            <button
              type="button"
              onClick={() => void retry()}
              disabled={pending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline/50 px-3 py-1.5 text-[12.5px] font-medium text-ink-secondary hover:bg-raised hover:text-ink disabled:opacity-50"
            >
              {pending && <Loader2 size={13} className="animate-spin" />}
              {t("connectors.action.retry")}
            </button>
            {!pending && (
              <button
                type="button"
                onClick={hideMacLocalControlUntilRelaunch}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-ink-secondary hover:bg-raised hover:text-ink"
              >
                {t("approval.action.notNow")}
              </button>
            )}
          </div>
        </div>
      </div>}
    </section>
  );
}
