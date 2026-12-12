// "Add a device" on the Devices page (Settings > Permissions > My devices, #6086):
// one way to add a device, and only the ways that work here. On the desktop
// app's own computer, this computer's phone flow (over HTTPS, Tailscale or
// Wi-Fi); where the server hands out pairing codes to this session, a one-time
// code for another computer or client. Both: one choice between the two, drawn
// with the app's segmented control. One only: that one, with no choice. A way
// that cannot work here is not drawn.
import type { Ref } from "react";
import { ShieldCheck } from "lucide-react";

import { t } from "@/lib/i18n";
import { PhoneSetupFlowView, type PhoneSetupController } from "../PhoneSetupFlow";
import { deriveCompanionPanelStatus, pairingSurfaceCopy } from "../remote-access-status";
import { SegmentedChoice } from "../SegmentedChoice";
import { ServerPairingCard } from "../ServerPairingCard";
import { SettingsGroup, SettingsTextRow } from "../SettingsPrimitives";
import { pairingCodeShown, type PairingCodeAccess } from "../usePairingCodeAccess";

/** How a device gets added here: this computer's phone flow, or the server's
 * one-time pairing code. */
export type AddMethod = "phone" | "code";

/** The ways to add a device this window can offer, in order. */
function addMethods(input: { phoneFlow: boolean; pairingCode: boolean }): AddMethod[] {
  return [...(input.phoneFlow ? ["phone" as const] : []), ...(input.pairingCode ? ["code" as const] : [])];
}

/** `flowRef`: the phone flow, which the page brings into view on a pairing
 * request. `focusRequest`: that request, for the code form where it is the
 * only way. */
export function AddDeviceGroup({ controller: c, access, method, onMethod, flowRef, focusRequest, phoneOffered, phoneVisible, actionError, showRemoteAccess }: {
  controller: PhoneSetupController;
  access: PairingCodeAccess;
  method: AddMethod;
  onMethod: (next: AddMethod) => void;
  flowRef: Ref<HTMLDivElement>;
  focusRequest: number;
  phoneOffered: boolean;
  phoneVisible: boolean;
  actionError: string | null;
  showRemoteAccess: boolean;
}) {
  const methods = addMethods({ phoneFlow: phoneOffered, pairingCode: pairingCodeShown(access) });
  // a choice that is not offered here is never the one shown
  const shown = methods.includes(method) ? method : methods[0];
  const desktopHint = !phoneOffered && typeof window !== "undefined" && !window.ogb && access.offered;
  if (!methods.length && !desktopHint) return null;
  const status = c.state && !(showRemoteAccess && c.state.error) ? deriveCompanionPanelStatus(c.state) : null;
  const pairedCount = c.state?.devices.length ?? 0;
  const route = pairingSurfaceCopy(c);
  return (
    <SettingsGroup
      title={t("settings.addDevice.title")}
      groupId="devicesAdd"
      accessory={status ? (
        <span className="min-w-0 truncate text-[12px] leading-[18px] text-ink-secondary" data-devices-paired={pairedCount}>{status.label}</span>
      ) : undefined}
    >
      {methods.length > 1 && (
        <div className="px-3.5 pt-2.5">
          <SegmentedChoice fill label={t("settings.addDevice.method")} value={shown} onPick={onMethod} data-add-device-method={shown}
            options={[
              { value: "phone", label: t("settings.addDevice.phone") },
              { value: "code", label: t("settings.addDevice.code") },
            ]} />
        </div>
      )}
      {methods.includes("phone") && (
        <div hidden={shown !== "phone"} ref={flowRef} tabIndex={-1} data-phone-pairing="computer" className="scroll-mt-4 px-3.5 py-2.5 focus:outline-none">
          {/* the way in this pairing goes through, by name, and whether a
              paired device keeps working away from this network */}
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1" data-pairing-route="">
            <p className="text-[12.5px] font-medium text-ink">{route.title}</p>
            {pairedCount > 0 && c.hostedReady && (
              <p className="flex items-center gap-1.5 text-[12px] text-ink-secondary" data-works-away="">
                <ShieldCheck size={13} aria-hidden="true" className="text-accent" /> {t("remote.worksAway")}
              </p>
            )}
            <p className="basis-full text-[12px] leading-4 text-ink-secondary">{route.subtitle}</p>
          </div>
          {phoneVisible && <PhoneSetupFlowView controller={{ ...c, error: null }} variant="settings" />}
          {phoneVisible && actionError && <SettingsTextRow tone="danger" live>{actionError}</SettingsTextRow>}
        </div>
      )}
      {methods.includes("code") && (
        <div hidden={shown !== "code"} className="px-3.5 py-2.5" data-add-device-code="">
          <p className="text-[12px] leading-4 text-ink-secondary">{t(methods.length > 1 ? "settings.addDevice.codeSubtitle" : "remote.serverPairing.subtitle")}</p>
          <ServerPairingCard access={access} focusRequest={methods.length > 1 ? 0 : focusRequest} />
        </div>
      )}
      {desktopHint && (
        <div className="px-3.5 py-2.5 text-[12px] leading-4 text-ink-secondary" data-add-device-desktop-only="">
          {t("remote.desktopOnly.subtitle", { settings: t("settings.sub.devices") })}
        </div>
      )}
    </SettingsGroup>
  );
}
