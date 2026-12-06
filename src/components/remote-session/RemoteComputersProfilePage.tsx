import { Monitor, Smartphone } from "lucide-react";

import { PAGE_PRIMARY_BUTTON, PageHeader } from "@/components/content-page";
import { companionBridge, usePhoneSetupController } from "@/components/PhoneSetupFlow";
import { pairingCodeShown, usePairingCodeAccess } from "@/components/usePairingCodeAccess";
import { t } from "@/lib/i18n";
import { phonePairingSettingsAction } from "@/lib/phone-pairing";
import { currentProfileView } from "@/state/store/reduce-profile";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { MyDevicesList } from "./MyDevicesList";
import { RemoteSessionsAdminPage } from "./RemoteSessionsAdminPage";
import { useMyDeviceRows } from "./useMyDeviceRows";

function PersonalComputers() {
  const dispatch = useStoreDispatch();
  const email = useStoreSelector((state) => state.config?.profile?.email ?? "");
  const remoteAllowed = useStoreSelector((state) => state.config?.managedPolicy?.remoteAccess !== false);
  const companion = usePhoneSetupController(email);
  const { devices, paired } = useMyDeviceRows(companion, true);
  const pairingCode = usePairingCodeAccess();
  const canPair = companionBridge() !== null ? remoteAllowed : pairingCodeShown(pairingCode);

  return (
    <div data-profile-personal-computers="">
      <PageHeader name="my-computers" icon={Monitor} title={t("myProfile.computers.title")} actions={canPair && (
        <button type="button" data-profile-pair-phone="" className={PAGE_PRIMARY_BUTTON} onClick={() => dispatch(phonePairingSettingsAction())}>
          <Smartphone size={15} aria-hidden="true" /> {t("myProfile.computers.pairPhone")}
        </button>
      )} />
      <div role="table" className="mt-4" aria-label={t("myDevices.title")}>
        <MyDevicesList devices={devices} paired={paired} />
      </div>
      {companion.error && <p role="alert" className="mt-2 text-[13px] text-danger">{companion.error}</p>}
    </div>
  );
}

export function RemoteComputersProfilePage({ organization }: { organization: boolean }) {
  const view = useStoreSelector(currentProfileView);
  const dispatch = useStoreDispatch();
  return organization
    ? <RemoteSessionsAdminPage profile={{
      tab: view === "remote-sessions" ? "sessions" : "computers",
      onTab: (tab) => dispatch({ type: "showProfile", view: tab === "sessions" ? "remote-sessions" : "remote" }),
    }} />
    : <PersonalComputers />;
}
