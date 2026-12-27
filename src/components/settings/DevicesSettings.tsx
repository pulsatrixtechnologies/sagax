// Settings > Computer > Devices (#6086): everything about the person's devices
// on one page, each part a component of its own.
// - The one device list (MyDevicesList, rows from useMyDeviceRows): this
//   computer first, what bots may do with another one, rename and remove; what
//   a phone paired to this computer may do back (its screen, its browser) and
//   its unpairing; the session a browser or an app holds on this server and its
//   sign-out. One device, one row; no second list anywhere on the page.
// - One way to add a device (AddDeviceGroup): this computer's phone flow, and
//   the server's one-time pairing code where the server offers it.
// - Remote access to this computer (RemoteAccessGroup): on and off, keep it
//   awake, each direct way in, Tailscale, the secure access account, the
//   addresses a device can reach.
//
// It is the home of the former Remote access controls. Settings > Computer shows
// the device list and keeps a row that opens
// this page; an old link to Remote access, and a pairing request
// (phonePairingSettingsAction), open it too.
import { useEffect, useRef, useState } from "react";

import { saveComputerOrder } from "@/lib/desktop-bridge";
import { useAdvancedMode } from "@/lib/interface-mode";
import { t } from "@/lib/i18n";
import { useStoreFields } from "@/state/store-selector";
import { revealPhonePairing } from "@/lib/phone-pairing";
import { companionBridge, usePhoneSetupController } from "../PhoneSetupFlow";
import { useCloudPeek } from "../remote-session/computer-order-rows";
import { MyDevicesList } from "../remote-session/MyDevicesList";
import { useMyDeviceRows } from "../remote-session/useMyDeviceRows";
import { SettingsGroup, SettingsNotice, SettingsTextRow } from "../SettingsPrimitives";
import { pairingCodeShown, usePairingCodeAccess } from "../usePairingCodeAccess";
import { ApplicationAccess } from "./ApplicationAccess";
import { AddDeviceGroup, type AddMethod } from "./AddDeviceGroup";
import { RemoteAccessGroup } from "./RemoteAccessGroup";
import { SubPageEntry } from "./sub-page-entry";

export function DevicesSettings({ listOnly = false }: { /** Only the list (the Computer page, M-20261208-056): pairing and remote access stay on the Devices page. */ listOnly?: boolean } = {}) {
  const state = useStoreFields("config", "appSettingsPhonePairing");
  const advanced = useAdvancedMode();
  // the account's email, so the pairing starts from it (as the welcome tour does)
  const c = usePhoneSetupController(state.config?.profile?.email ?? "");
  const access = usePairingCodeAccess();
  const rows = useMyDeviceRows(c);
  const cloudLine = useCloudPeek(rows.hasBridge);
  const orderSignature = (rows.order ?? []).join("\n");
  const [pendingOrder, setPendingOrder] = useState<{ signature: string; order: string[] } | null>(null);
  const savedOrder = pendingOrder?.signature === orderSignature ? pendingOrder.order : rows.order;
  const [method, setMethod] = useState<AddMethod>("phone");
  // counts up when a pairing request opened this page (lib/phone-pairing.ts)
  const focusRequest = listOnly ? 0 : state.appSettingsPhonePairing;
  const pairingFlow = useRef<HTMLDivElement>(null);
  const revealed = useRef(0);
  const companion = c.state;
  const phoneOffered = companionBridge() !== null;
  const phoneVisible = phoneOffered && (method === "phone" || !pairingCodeShown(access));
  const showRemoteAccess = advanced && companion !== null;
  const actionError = showRemoteAccess && c.error === companion.error ? null : c.error;

  // A pairing request shows the phone flow. It is drawn once the host's state
  // is read; bring it into view then, once per request. Any other Settings
  // navigation ends the request (0).
  useEffect(() => {
    if (focusRequest) setMethod("phone");
  }, [focusRequest]);
  useEffect(() => {
    if (!focusRequest) revealed.current = 0;
    else if (companion && phoneVisible && revealed.current !== focusRequest && revealPhonePairing(pairingFlow.current)) revealed.current = focusRequest;
  }, [focusRequest, companion, phoneVisible]);

  // An enrolled organization can turn remote access off: the desktop refuses a
  // new pairing and turning remote access on. Devices stay listed as before.
  const managed = state.config?.managedPolicy;
  const remoteBlocked = managed?.remoteAccess === false ? t("policy.remoteBlocked", { organization: managed.organizationName }) : null;
  const managedBy = managed?.remoteAccess === false ? t("policy.managedBy", { organization: managed.organizationName }) : null;

  const list = (
      <SettingsGroup title={t("myDevices.title")} groupId="devicesList">
        {rows.devices.length === 0 ? (
          !rows.error && <SettingsTextRow live>{t(rows.loading ? "common.checking" : "remote.devices.empty")}</SettingsTextRow>
        ) : (
          <div role="table" aria-label={t("myDevices.title")} data-devices-list="" className="@container/remote px-3.5">
            <MyDevicesList devices={rows.devices} paired={rows.paired} signedIn={rows.signedIn}
              order={rows.hasBridge ? { saved: savedOrder, cloudLine, onChange: (next) => { setPendingOrder({ signature: orderSignature, order: next }); void saveComputerOrder(next).catch(() => setPendingOrder(null)); } } : undefined} />
          </div>
        )}
        {rows.error && <SettingsTextRow tone="danger" live>{rows.error}</SettingsTextRow>}
        {/* A paired phone's control (Allow computer view, Allow browser, Unpair) fails through c.error, which
            only AddDeviceGroup and RemoteAccessGroup draw, both gone in listOnly: show it here too, or a failed
            change or unpair leaves no reason on the page. */}
        {listOnly && actionError && <SettingsTextRow tone="danger" live>{actionError}</SettingsTextRow>}
        {listOnly && <SubPageEntry id="computer.devices" summary={t("settings.sub.devices.summary")} />}
      </SettingsGroup>
  );
  return (
    <div className="flex flex-col gap-3" data-devices-page="">
      {listOnly ? list : <ApplicationAccess list={list} addSession={rows.addSession}>
        {remoteBlocked && <SettingsNotice tone="neutral">{remoteBlocked}</SettingsNotice>}
        <AddDeviceGroup controller={c} access={access} method={method} onMethod={setMethod} flowRef={pairingFlow} focusRequest={focusRequest}
          phoneOffered={phoneOffered} phoneVisible={phoneVisible} actionError={actionError} showRemoteAccess={showRemoteAccess} />

        {showRemoteAccess && (
          <RemoteAccessGroup controller={c} state={companion} remoteBlocked={remoteBlocked !== null} managedBy={managedBy}
            actionError={phoneVisible ? null : actionError} phoneVisible={phoneVisible}
            onPair={() => { setMethod("phone"); revealPhonePairing(pairingFlow.current); }} />
        )}
      </ApplicationAccess>}
    </div>
  );
}
