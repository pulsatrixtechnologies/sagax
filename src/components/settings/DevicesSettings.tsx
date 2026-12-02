// Settings > Computer > Devices (#6086): everything about the person's devices
// on one page. The list (this computer first, what bots may do with another
// one, rename and remove), what a phone paired to this computer may do (its
// screen, its browser, and unpairing it), one way to add a device (a phone over
// HTTPS, Tailscale or Wi-Fi, or a one-time pairing code for another computer or
// client), and remote access to this computer (on and off, keep it awake, the
// Tailscale state, the addresses a device can reach).
//
// It holds what the former Remote access page held: that screen was mounted by
// no page any more, so the phone pairing and the phones paired to this computer
// could not be reached, and the sidebar's "Connect your phone" opened a page
// with no pairing on it. Settings > Computer keeps a row that opens this page,
// and this page is the one device list: it draws it with the app's own rows and
// skin tokens (src/components/remote-session/MyDevicesList.tsx) and folds a
// paired phone into the row of the phone it is, so the page shows one device
// once and never carries a second list.
import { useEffect, useRef, useState } from "react";

import { t } from "@/lib/i18n";
import { useStore } from "@/state/store";
import { myDevices, useDesktopBridgeStatus, type MyDevice } from "@/lib/desktop-bridge";
import { useAdvancedMode } from "@/lib/interface-mode";
import { revealPhonePairing } from "@/lib/phone-pairing";
import { SettingsText } from "../SettingsLink";
import { ConnectionDetail } from "../ConnectionDetail";
import {
  PhoneSetupFlowView,
  companionBridge,
  usePhoneSetupController,
  type CompanionState,
  type PhoneDevice,
} from "../PhoneSetupFlow";
import {
  deriveCompanionPanelStatus,
  deriveTailscalePairingStatus,
} from "../CompanionSection";
import { ServerPairingCard } from "../ServerPairingCard";
import {
  MyDevicesList,
  pairedOnRows,
  pairedOnlyDevices,
  type PairedPhone,
} from "../remote-session/MyDevicesList";
import {
  DescribedRow,
  PILL,
  SettingsGroup,
  SettingsNotice,
  SettingsTextRow,
  Switch,
} from "../SettingsPrimitives";

/** A phone paired to this computer, with whether it is connected right now. */
export type ConnectedPhone = PhoneDevice & { online: boolean };

/** The phones paired to this computer, as the one device list needs them: the
 * host says which ones are connected now, the rest read by their last sight. */
export function companionPhones(state: Pick<CompanionState, "devices" | "connectedDeviceIds"> | null): ConnectedPhone[] {
  if (!state) return [];
  const connected = new Set(state.connectedDeviceIds ?? []);
  return state.devices.map((device) => ({ ...device, online: connected.has(device.id) }));
}

/** The rows of the page's one list: the person's installs first, in the order
 * the server gives, then a phone paired to this computer that the server does
 * not know (#6086: one list, never two). */
export function deviceRows(listed: readonly MyDevice[], phones: readonly ConnectedPhone[]): MyDevice[] {
  return [...listed, ...pairedOnlyDevices(listed, phones)];
}

export interface ConnectionRoute { label: string; value: string }

/** The addresses a device can dial to reach this computer: the secure route
 * first, then Tailscale, the local network, the nearby name and any other
 * address the host holds, each with its port. */
export function connectionRoutes(state: Pick<CompanionState, "port" | "tailnetName" | "tailscale" | "lan" | "discovery" | "addresses" | "endpoints">): ConnectionRoute[] {
  const hosted = state.endpoints?.find((endpoint) => endpoint.kind === "hosted");
  return [
    hosted ? { label: t("remote.connection.secureRoute"), value: hosted.url } : null,
    state.tailnetName ? { label: "Tailscale", value: `${state.tailnetName}:${state.port}` } : null,
    state.lan ? { label: t("remote.connection.wifi"), value: `${state.lan}:${state.port}` } : null,
    state.discovery?.name ? { label: t("remote.connection.discovery"), value: `${state.discovery.name}:${state.port}` } : null,
    ...(state.addresses ?? [])
      .filter((address) => address !== state.lan && address !== state.tailscale)
      .map((address, index): ConnectionRoute => ({ label: t("remote.connection.localRoute", { index: index + 1 }), value: `${address}:${state.port}` })),
  ].filter((route): route is ConnectionRoute => Boolean(route));
}

/** How a device gets added here: this computer's phone flow, or the server's
 * one-time pairing code. */
export type AddMethod = "phone" | "code";

export function DevicesSettings() {
  const { state } = useStore();
  const advanced = useAdvancedMode();
  // the account's email, so the pairing starts from it (as the welcome tour does)
  const email = state.config?.profile?.email ?? "";
  // counts up when "Connect your phone" opened this page (lib/phone-pairing.ts)
  const focusRequest = state.appSettingsPhonePairing;
  const c = usePhoneSetupController(email);
  const phoneFlow = companionBridge() !== null;
  const pairingFlow = useRef<HTMLDivElement>(null);
  const revealed = useRef(0);
  const listed = myDevices(useDesktopBridgeStatus());
  const [method, setMethod] = useState<AddMethod>("phone");

  // The pairing shows once the host's state is read; bring it into view then,
  // once per request. Any other Settings navigation ends the request (0).
  useEffect(() => {
    if (!focusRequest) revealed.current = 0;
    else if (revealed.current !== focusRequest && revealPhonePairing(pairingFlow.current)) revealed.current = focusRequest;
  }, [focusRequest, c.state]);

  const managed = state.config?.managedPolicy;
  const remoteBlocked = managed?.remoteAccess === false ? t("policy.remoteBlocked", { organization: managed.organizationName }) : null;
  const managedBy = managed?.remoteAccess === false ? t("policy.managedBy", { organization: managed.organizationName }) : null;

  const companion = c.state;
  const phones = companionPhones(companion);
  const devices = deviceRows(listed, phones);
  const phoneById = new Map(phones.map((phone) => [phone.id, phone]));
  const paired: Record<string, PairedPhone> = {};
  for (const [rowKey, phoneId] of Object.entries(pairedOnRows(listed, phones))) {
    const phone = phoneById.get(phoneId);
    if (!phone) continue;
    paired[rowKey] = {
      busy: c.busy,
      view: {
        value: phone.cloudDesktopAccess,
        disabled: c.busy,
        onChange: (next) => void c.act((bridge) => bridge.cloudDesktop(phoneId, next)),
      },
      // what a phone may do with the browser stayed an advanced setting
      browser: advanced
        ? {
          value: phone.browserControlAccess === true,
          disabled: c.busy,
          onChange: (next) => void c.act((bridge) => bridge.browserControl(phoneId, next)),
        }
        : null,
      onRemove: () => void c.act((bridge) => bridge.revoke(phoneId)),
    };
  }

  const panelStatus = companion ? deriveCompanionPanelStatus(companion) : null;
  const tailscaleStatus = companion
    ? deriveTailscalePairingStatus(companion, c.tailscaleAvailable)
    : null;
  const routes = companion ? connectionRoutes(companion) : [];
  const onlyLocal = Boolean(companion?.enabled && !companion.tailscale && !routes.some((route) => route.label === t("remote.connection.secureRoute")));

  return (
    <div className="flex flex-col gap-3" data-devices-page="">
      {remoteBlocked && <SettingsNotice tone="neutral">{remoteBlocked}</SettingsNotice>}

      {/* One list, one row per machine, this device first: what bots may do
          with it, and, for a phone paired here, what it may do back. */}
      <SettingsGroup title={t("myDevices.title")} groupId="devicesList">
        {devices.length === 0 ? (
          <SettingsTextRow>{t("remote.devices.empty")}</SettingsTextRow>
        ) : (
          <div role="table" aria-label={t("myDevices.title")} data-devices-list="" className="@container/remote px-3.5">
            <MyDevicesList devices={devices} paired={paired} />
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup
        title={t("settings.addDevice.title")}
        groupId="devicesAdd"
        accessory={panelStatus ? (
          <span className="min-w-0 truncate text-[12px] leading-[18px] text-ink-secondary" data-devices-paired={phones.length}>
            {panelStatus.label}
          </span>
        ) : undefined}
      >
        {phoneFlow ? (
          <>
            <div role="radiogroup" aria-label={t("settings.addDevice.method")} data-add-device-method={method}
              className="mx-3.5 my-2 grid grid-cols-2 gap-1 rounded-xl bg-inset p-1">
              {([
                { value: "phone" as const, label: t("settings.addDevice.phone") },
                { value: "code" as const, label: t("settings.addDevice.code") },
              ]).map((option) => (
                <button key={option.value} type="button" role="radio" aria-checked={method === option.value}
                  onClick={() => setMethod(option.value)}
                  className={`rounded-lg px-3 py-1.5 text-[12.5px] transition-colors ${method === option.value ? "bg-raised text-ink shadow" : "text-ink-secondary hover:text-ink"}`}>
                  {option.label}
                </button>
              ))}
            </div>
            <div hidden={method !== "phone"} ref={pairingFlow} tabIndex={-1} data-phone-pairing="computer"
              className="scroll-mt-4 px-3.5 pb-2.5 focus:outline-none">
              <PhoneSetupFlowView controller={c} variant="settings" />
            </div>
            <div hidden={method !== "code"} className="px-3.5 pb-2.5">
              <ServerPairingCard embedded />
            </div>
          </>
        ) : (
          <div className="px-3.5 pb-2.5">
            <SettingsText text={t("remote.desktopOnly.subtitle")} links={{ settings: { section: "companion" } }} />
            <div className="mt-3">
              <ServerPairingCard embedded />
            </div>
          </div>
        )}
      </SettingsGroup>

      {/* What may reach this computer at all: the host's own switches, the
          Tailscale state, and the addresses a device can dial. */}
      {companion && tailscaleStatus && (
        <SettingsGroup title={t("remote.title")} groupId="devicesRemote">
          <DescribedRow label={t("remote.title")} description={t("remote.toggleDetail")} rowId="remoteAccess">
            <Switch checked={companion.enabled} aria-label={t("remote.title")}
              disabled={c.busy || (Boolean(remoteBlocked) && !companion.enabled)}
              title={managedBy ?? undefined}
              onClick={() => void c.act((bridge) => (companion.enabled ? bridge.stop() : bridge.start()))} />
          </DescribedRow>
          <DescribedRow label={t("remote.keepAwake")} description={t("remote.keepAwakeDetail")} rowId="remoteKeepAwake">
            <Switch checked={companion.keepAwake} aria-label={t("remote.keepAwakeAria")}
              disabled={c.busy || !companion.enabled}
              onClick={() => void c.act((bridge) => bridge.keepAwake(!companion.keepAwake))} />
          </DescribedRow>
          <DescribedRow label={t("remote.pairing.tailscale.title")} help={t("remote.tailscaleCard.subtitle")}
            rowId="remoteTailscale"
            description={<span aria-live="polite">{tailscaleStatus.title}. {tailscaleStatus.detail}</span>}>
            {tailscaleStatus.kind === "ready" ? (
              <button type="button" disabled={c.busy || c.accountBusy || Boolean(managedBy)} title={managedBy ?? undefined}
                onClick={() => { c.useTailscale(); setMethod("phone"); }} className={PILL}>
                {t("remote.pairOverTailscale")}
              </button>
            ) : (
              <button type="button" disabled={c.busy || c.accountBusy || (Boolean(managedBy) && !companion.enabled)}
                title={managedBy ?? undefined} onClick={c.refreshTailscale} className={PILL}>
                {c.busy ? t("common.checking") : managedBy && !companion.enabled ? managedBy : companion.enabled ? t("remote.checkAgain") : t("remote.turnOnAndCheck")}
              </button>
            )}
          </DescribedRow>
          <DescribedRow label={t("remote.connection.title")} description={t("remote.connection.detail")} rowId="remoteConnections"
            below={(
              <div className="mt-2 flex flex-col gap-2" data-connection-routes={routes.length}>
                {routes.length === 0
                  ? <p className="text-[12px] text-ink-secondary">{t("remote.connection.none")}</p>
                  : routes.map((route) => <ConnectionDetail key={`${route.label}:${route.value}`} {...route} />)}
                {onlyLocal && <p className="text-[12px] leading-relaxed text-ink-secondary">{t("remote.localOnly")}</p>}
              </div>
            )} />
          {(c.error || companion.error) && <SettingsTextRow tone="danger" live>{c.error ?? companion.error}</SettingsTextRow>}
        </SettingsGroup>
      )}
    </div>
  );
}
