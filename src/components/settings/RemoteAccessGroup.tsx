// "Remote access" on the Devices page (Settings > Computer > Devices, #6086):
// what may reach this computer at all. The switch that cuts every remote
// connection, keeping the computer awake, each direct way in as its own switch
// (this Wi-Fi, the private network), the Tailscale state with the pairing that
// goes through it, the pairing on this Wi-Fi, the secure access account, and
// the addresses a device can dial. Every control of the former Remote access
// screen is here, once.
import { t } from "@/lib/i18n";
import { ConnectionDetail } from "../ConnectionDetail";
import { companionAccountActionError, type CompanionState, type PhoneSetupController } from "../PhoneSetupFlow";
import { connectionRoutes, deriveTailscalePairingStatus, reachableOnlyLocally } from "../remote-access-status";
import { DescribedRow, PILL, SettingsGroup, SettingsTextRow, Switch } from "../SettingsPrimitives";

/** The way in a pairing started from this group goes through. */
export type DirectPairing = "tailscale" | "wifi";

/** `managedBy`: the organization that turned remote access off, as the words
 * its controls carry. `onPair`: a pairing was started from here; the page shows
 * the phone flow. */
export function RemoteAccessGroup({ controller: c, state, remoteBlocked, managedBy, actionError, phoneVisible, onPair }: {
  controller: PhoneSetupController;
  state: CompanionState;
  remoteBlocked: boolean;
  managedBy: string | null;
  actionError: string | null;
  phoneVisible: boolean;
  onPair: (through: DirectPairing) => void;
}) {
  const tailscale = deriveTailscalePairingStatus(state, c.tailscaleAvailable);
  const routes = connectionRoutes(state);
  const resting = c.busy || !state.enabled;
  return (
    <SettingsGroup title={t("remote.title")} groupId="devicesRemote">
      <DescribedRow label={t("remote.title")} description={t("remote.toggleDetail")} rowId="remoteAccess">
        <Switch checked={state.enabled} aria-label={t("remote.title")}
          disabled={c.busy || (remoteBlocked && !state.enabled)}
          title={managedBy ?? undefined}
          onClick={() => void c.act((bridge) => (state.enabled ? bridge.stop() : bridge.start()))} />
      </DescribedRow>
      <DescribedRow label={t("remote.keepAwake")} description={t("remote.keepAwakeDetail")} rowId="remoteKeepAwake">
        <Switch checked={state.keepAwake} aria-label={t("remote.keepAwakeAria")} disabled={resting}
          onClick={() => void c.act((bridge) => bridge.keepAwake(!state.keepAwake))} />
      </DescribedRow>
      {/* Each direct way in is its own switch, so turning one on never quietly
          turns the other one on with it. The private network goes on through
          the check, which is what learns the name a phone dials by that way in. */}
      <DescribedRow label={t("remote.wifiRoute")} description={t("remote.wifiRouteDetail")} rowId="remoteWifiRoute">
        <Switch checked={state.routes?.wifi === true} aria-label={t("remote.wifiRouteAria")} disabled={resting}
          onClick={() => void c.act((bridge) => bridge.setRoute("wifi", state.routes?.wifi !== true))} />
      </DescribedRow>
      <DescribedRow label={t("remote.tailnetRoute")} description={t("remote.tailnetRouteDetail")} rowId="remoteTailnetRoute">
        <Switch checked={state.routes?.tailscale === true} aria-label={t("remote.tailnetRouteAria")} disabled={resting}
          onClick={() => void c.act((bridge) => (state.routes?.tailscale === true ? bridge.setRoute("tailscale", false) : bridge.refreshTailscale()))} />
      </DescribedRow>
      <DescribedRow label={t("remote.pairing.tailscale.title")} help={t("remote.tailscaleCard.subtitle")}
        rowId="remoteTailscale"
        description={<span aria-live="polite">{tailscale.title}. {tailscale.detail}</span>}>
        {tailscale.kind === "ready" ? (
          <button type="button" data-pair-through="tailscale" disabled={c.busy || c.accountBusy || Boolean(managedBy)} title={managedBy ?? undefined}
            onClick={() => { c.useTailscale(); onPair("tailscale"); }} className={PILL}>
            {t("remote.pairOverTailscale")}
          </button>
        ) : (
          <button type="button" disabled={c.busy || c.accountBusy || (Boolean(managedBy) && !state.enabled)}
            title={managedBy ?? undefined} onClick={c.refreshTailscale} className={PILL}>
            {c.busy ? t("common.checking") : managedBy && !state.enabled ? managedBy : state.enabled ? t("remote.checkAgain") : t("remote.turnOnAndCheck")}
          </button>
        )}
      </DescribedRow>
      <DescribedRow label={t("remote.pairing.wifi.title")} description={t("remote.wifi.detail")} rowId="remoteWifiPairing">
        <button type="button" data-pair-through="wifi" disabled={c.busy || c.accountBusy}
          onClick={() => { c.useLocal(); onPair("wifi"); }} className={PILL}>
          {t("remote.wifi.pair")}
        </button>
      </DescribedRow>
      <SecureAccessAccountRow controller={c} phoneVisible={phoneVisible} />
      <DescribedRow label={t("remote.connection.title")} description={t("remote.connection.detail")} rowId="remoteConnections"
        below={(
          <div className="mt-2 flex flex-col gap-2" data-connection-routes={routes.length}>
            {routes.length === 0
              ? <p className="text-[12px] text-ink-secondary">{t("remote.connection.none")}</p>
              : routes.map((route) => <ConnectionDetail key={`${route.label}:${route.value}`} {...route} />)}
            {reachableOnlyLocally(state) && <p className="text-[12px] leading-relaxed text-ink-secondary">{t("remote.localOnly")}</p>}
          </div>
        )} />
      {actionError && <SettingsTextRow tone="danger" live>{actionError}</SettingsTextRow>}
    </SettingsGroup>
  );
}

/** The account the secure route runs on: who is signed in, signing out, and a
 * retry when it needs attention. Signed out, it only says a pairing will ask. */
function SecureAccessAccountRow({ controller: c, phoneVisible }: {
  controller: Pick<PhoneSetupController, "account" | "accountBusy" | "accountError" | "accountAct" | "retryAccount" | "phase" | "setupTimedOut">;
  phoneVisible: boolean;
}) {
  const status = c.account?.status;
  const signingIn = phoneVisible && c.phase === "sign-in";
  const flowShowsAccountError = signingIn || (phoneVisible && c.phase === "verifying");
  const flowShowsAccountStatus = signingIn && c.account?.available && !c.setupTimedOut;
  const actionError = flowShowsAccountError ? null : companionAccountActionError(c.account, c.accountError);
  const line = status === "ready" ? t("remote.account.signedIn", { email: c.account?.email ?? t("remote.account.yourAccount") })
    : status === "connecting" ? t("remote.account.connecting")
    : status === "error" ? flowShowsAccountStatus ? null : c.account?.message ?? t("remote.account.error")
    : t("remote.account.idle");
  const signedIn = status === "ready" || status === "connecting" || status === "error";
  return (
    <DescribedRow label={t("remote.account.title")} rowId="remoteAccount"
      description={<span aria-live="polite" data-secure-account={status ?? "unknown"}>{line}</span>}
      below={actionError ? <p role="alert" className="mt-1 text-[12px] text-danger">{actionError}</p> : undefined}>
      {signedIn ? (
        <>
          {status === "error" && c.account?.problem !== "sign_in" && (
            <button type="button" data-secure-account-retry="" disabled={c.accountBusy} onClick={c.retryAccount} className={PILL}>
              {c.accountBusy ? t("remote.account.retrying") : t("remote.account.retry")}
            </button>
          )}
          <button type="button" data-secure-account-signout="" disabled={c.accountBusy}
            onClick={() => void c.accountAct((remote) => remote.signOut())} className={PILL}>
            {t("remote.account.signOut")}
          </button>
        </>
      ) : null}
    </DescribedRow>
  );
}
