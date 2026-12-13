import { Check, EyeOff, GripVertical, Scan, X } from "lucide-react";
import { PILL, PRIMARY_PILL } from "../SettingsPrimitives";
import { t } from "@/lib/i18n";
import { permissionLabels } from "./permissionLabels";
import type { PermissionView, PermissionAction } from "./protocol";

export function PermissionCard({ view, app, act }: {
  view: PermissionView; app: string; act: (action: PermissionAction) => void;
}) {
  const { state, list, drag, failed, relaunch } = view;
  if (state === "entry") return null;
  const close = <button type="button" aria-label={t("common.close")} onClick={() => act("dismiss")}
    className="absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-full bg-ink/5 hover:bg-ink/10"><X size={14} /></button>;
  if (list) {
    const first = state === "accessibility";
    return <section role="dialog" aria-labelledby="permission-title"
      onKeyDown={event => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        act("dismiss");
      }}
      className="menu-edge relative mx-auto flex w-full max-w-[440px] flex-col items-center gap-2 rounded-[22px] bg-panel p-5 text-center text-[13px] shadow-xl">
      {close}
      {drag && <button draggable onDragStart={event => { event.preventDefault(); act("drag"); }}
        onClick={() => act("retry")}
        className="menu-edge flex cursor-grab items-center gap-2 rounded-full bg-composer px-4 py-2 text-base font-semibold shadow-md">
        <img draggable={false} width={28} height={28} src="/app-icon-192.png" alt="" />{app}<GripVertical size={16} />
      </button>}
      <strong id="permission-title" className="text-[15px]">
        {drag ? t(first ? "quickBar.drag" : "quickBar.dragAgain") : t(permissionLabels[list])}
      </strong>
      <p className="text-ink-secondary">{t(first ? "osPermission.accessibility.why" : "osPermission.screen.why")}</p>
      <span className="text-xs text-ink-secondary">{first ? "1" : "2"} / 2{drag && <> · {t(permissionLabels[list])}</>}</span>
      <p>{t("quickBar.fallback", { app })}</p>
      {failed && <p role="alert">{t("quickBar.manual")}</p>}
      <div className="flex flex-wrap justify-center gap-2">
        <button className={PILL} onClick={() => act("retry")}>{t("osPermission.action.openSystemSettings")}</button>
        {!first && relaunch && <button className={PRIMARY_PILL} onClick={() => act("relaunch")}>{t("osPermission.action.relaunch")}</button>}
      </div>
      {!first && relaunch && <small>{t("osPermission.screen.hintAlreadyOn")}</small>}
      <div className="flex">
        {(["accessibility", "screen"] as const).map((id, i) =>
          <button key={id} aria-label={String(i + 1)} aria-current={state === id} onClick={() => act(id)}
            className="group p-2"><span className="block size-2 rounded-full bg-ink/20 group-aria-current:bg-ink" /></button>)}
      </div>
    </section>;
  }
  const before = state === "before";
  const closed = state === "closed";
  const Icon = before ? Scan : closed ? EyeOff : Check;
  return <section aria-labelledby="permission-title"
    className="menu-edge relative mx-auto mt-2 flex max-w-[560px] gap-3 rounded-[22px] bg-panel p-5 text-sm shadow-xl">
    {closed && close}
    <Icon className="mt-0.5 shrink-0 text-accent-text" size={20} />
    <div className="flex-1">
      <strong id="permission-title" className="block pr-6 text-[15px]">
        {t(before ? "quickBar.before" : closed ? "quickBar.closed" : "quickBar.granted")}
      </strong>
      <p role="status" className="mt-1 text-ink-secondary">{t(before ? "quickBar.explain" : closed ? "quickBar.resume" :
        relaunch ? "quickBar.restart" : "quickBar.ready", { app })}</p>
      <div className="mt-3 flex justify-end gap-2">
        {!closed && <button className={PILL} onClick={() => act("dismiss")}>
          {t(before || relaunch ? "orgEngines.later" : "common.close")}</button>}
        {before || closed ? <button className={PRIMARY_PILL} onClick={() => act("allow")}>
          {t(before ? "osPermission.action.allow" : "computerScreen.resume")}</button> :
          relaunch && <button className={PRIMARY_PILL} onClick={() => act("relaunch")}>{t("osPermission.action.relaunch")}</button>}
      </div>
    </div>
  </section>;
}
