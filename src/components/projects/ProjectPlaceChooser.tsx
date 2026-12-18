// "Where this project lives" (D-20261216-055 A, E7 A): a list of radio rows,
// Auto first (the bot picks, the default), the cloud, each of the person's
// computers with its state, the Local VM, then the folder under the choice.
// A place that cannot be used is hidden, never greyed: the cloud without a
// server environment, This computer in a browser, a computer set to Never,
// the Local VM where it cannot run.
import { useId } from "react";
import { FolderOpen } from "lucide-react";

import { useStoreSelector } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { myDevices, useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import { localVmChoice, localVmDesktopState } from "@/lib/local-vm-choice";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { placeOffered, type EffectivePlace } from "@/lib/place";
import type { ProjectPlaceChoice } from "@/lib/project-view";
import { useDesktopCapabilities } from "../DesktopCapabilities";
import { PlaceIcon } from "../PlaceIcon";
import { FIELD, PILL } from "../SettingsPrimitives";

export interface PlaceOption {
  /** stable row id: auto, cloud, computer:<key>, this, vm */
  id: string;
  icon: EffectivePlace;
  label: string;
  hint?: string;
  choice: ProjectPlaceChoice;
  /** a folder can be chosen with the native picker (this computer) */
  browse?: boolean;
}

/** The places this person can choose here, in order. */
export function usePlaceOptions(): PlaceOption[] {
  const organization = usePerspicaxOrg() !== null;
  const config = useStoreSelector((state) => state.config);
  const bridge = useDesktopBridgeStatus();
  const { capabilities } = useDesktopCapabilities();
  const browser = capabilities.host.label === "Browser";
  const options: PlaceOption[] = [{ id: "auto", icon: "auto", label: t("place.auto"), hint: t("projects.place.autoHint"), choice: { where: "auto" } }];
  if (placeOffered("cloud", config, organization)) options.push({ id: "cloud", icon: "cloud", label: t("projects.place.cloud"), choice: { where: "cloud" } });
  const computers = myDevices(bridge).filter((device) => device.kind === "computer" && device.access !== "never");
  if (computers.length) {
    for (const device of computers) {
      options.push({
        id: `computer:${device.key}`, icon: "local",
        label: device.current ? t("place.local") : device.name,
        hint: device.current ? device.name : t(device.online ? "projects.place.online" : "projects.place.offline"),
        choice: { where: "this_computer", device: device.key },
        browse: device.current,
      });
    }
  } else if (!organization && !browser) {
    // A solo server is this computer: its folders are this server's.
    options.push({ id: "this", icon: "local", label: t("place.local"), choice: { where: "this_computer" }, browse: true });
  }
  const vm = localVmChoice({ cloudHome: config?.cloudHome === true, policyAllows: config?.managedPolicy?.computers.localVm !== false, desktop: localVmDesktopState(bridge, organization) });
  if (vm.shown && vm.selectable) {
    const ready = (bridge?.desktops ?? []).find((desktop) => desktop.online && desktop.capabilities?.localVm && desktop.access !== "never");
    const device = ready ? computers.find((candidate) => candidate.desktopId === ready.id)?.key : undefined;
    if (!organization || device) options.push({ id: "vm", icon: "vm", label: t("place.vm"), choice: { where: "local_vm", ...(device ? { device } : {}) } });
  }
  return options;
}

const sameChoice = (a: ProjectPlaceChoice, b: ProjectPlaceChoice) => a.where === b.where && (a.device ?? "") === (b.device ?? "");

export function ProjectPlaceChooser({ value, onChange, disabled }: {
  value: ProjectPlaceChoice;
  onChange: (next: ProjectPlaceChoice) => void;
  disabled?: boolean;
}) {
  const options = usePlaceOptions();
  const name = useId();
  const folderId = useId();
  const picked = options.find((option) => sameChoice(option.choice, value));
  const canPick = Boolean(picked?.browse && typeof window !== "undefined" && window.ogb?.pickFolder);
  const pick = async () => {
    const chosen = await window.ogb?.pickFolder?.(value.folder);
    if (chosen) onChange({ ...value, folder: chosen });
  };
  return (
    <div className="flex flex-col gap-4">
      <fieldset data-project-place-chooser="" disabled={disabled}>
        <legend className="pb-1.5 text-[12.5px] text-ink-secondary">{t("projects.place.where")}</legend>
        <div className="flex flex-col gap-1 rounded-[14px] border-[0.5px] border-border bg-card py-1.5">
          {options.map((option) => {
            const checked = picked?.id === option.id;
            return (
              <label key={option.id} data-project-place-option={option.id} className={cn("mx-1.5 flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] text-ink", checked ? "bg-hover" : "hover:bg-hover")}>
                <input type="radio" name={name} checked={checked} onChange={() => onChange({ ...option.choice, ...(option.choice.where === "auto" ? {} : { folder: value.folder }) })} className="size-3.5 shrink-0 accent-[var(--color-accent)]" />
                <PlaceIcon place={option.icon} size={15} className="shrink-0 text-ink-secondary" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.hint && <span className="shrink-0 text-[12px] text-ink-secondary">{option.hint}</span>}
              </label>
            );
          })}
        </div>
      </fieldset>
      {value.where !== "auto" && (
        <div>
          <label htmlFor={folderId} className="block pb-1.5 text-[12.5px] text-ink-secondary">{t("projects.place.folder")}</label>
          <div className="flex items-center gap-2">
            <input id={folderId} data-project-folder-field="" value={value.folder ?? ""} disabled={disabled} spellCheck={false} autoComplete="off"
              placeholder={t("projects.place.folderPlaceholder")} onChange={(event) => onChange({ ...value, folder: event.target.value })}
              className={cn(FIELD, "font-mono")} />
            {canPick && <button type="button" disabled={disabled} onClick={() => void pick()} className={cn(PILL, "shrink-0 gap-1.5")}><FolderOpen size={14} aria-hidden="true" />{t("projects.place.browse")}</button>}
          </div>
          <p className="mt-1 text-[12px] leading-4 text-ink-secondary">{t("projects.place.folderHelp")}</p>
        </div>
      )}
    </div>
  );
}
