// The person's one device list, ready to draw (#6086): the rows
// (my-device-rows.ts), what each paired phone may do, and the session each
// device holds, with the actions bound. The Devices page
// (Settings > Computer > Devices) draws it with MyDevicesList; any other view of
// the person's own computers and sessions takes the same hook and the same
// rows, so a device reads the same everywhere and is managed in one way.
import { useCallback, useEffect, useState } from "react";

import { companionBridge, type PhoneSetupController } from "@/components/PhoneSetupFlow";
import type { PairingCodeAccess } from "@/components/usePairingCodeAccess";
import { myDevices, useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { readableError } from "@/lib/plain-error";
import { api } from "@/state/store";
import type { DeviceListRow, DeviceSession, PairedPhone } from "./MyDevicesList";
import { companionPhones, deviceRowsModel, ownSessions, type ServerSession } from "./my-device-rows";

export interface ServerSessions {
  /** The person's own sessions on this server. */
  sessions: ServerSession[];
  /** This window's session, null on the server's own computer. */
  current: string | null;
  error: string | null;
  /** The session being signed out. */
  ending: string | null;
  signOut: (id: string) => void;
}

/** The sessions devices hold on this server, for a session that may read them
 * (`mayRead`: the same answer as for a pairing code). Only the person's own
 * are kept. */
export function useServerSessions(mayRead: boolean): ServerSessions {
  const [sessions, setSessions] = useState<ServerSession[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ending, setEnding] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const body = await api("/api/auth/sessions");
      const here = typeof body?.current === "string" ? body.current : null;
      setCurrent(here);
      setSessions(ownSessions(Array.isArray(body?.sessions) ? body.sessions : [], here));
      setError(null);
    } catch (failure) {
      setError(t("remote.serverPairing.error", { error: readableError(failure) }));
    }
  }, []);

  useEffect(() => {
    if (mayRead) void load();
  }, [mayRead, load]);

  const signOut = useCallback((id: string) => {
    setEnding(id);
    void api(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" })
      .then(load)
      .catch((failure: unknown) => setError(t("remote.serverPairing.error", { error: readableError(failure) })))
      .finally(() => setEnding(null));
  }, [load]);

  return { sessions: mayRead ? sessions : [], current, error, ending, signOut };
}

export interface MyDeviceRows {
  devices: DeviceListRow[];
  /** By row key: what the phone paired to this computer may do, and its unpairing. */
  paired: Record<string, PairedPhone>;
  /** By row key: the session that device holds, and its sign-out. */
  signedIn: Record<string, DeviceSession>;
  /** Why the sessions could not be read or ended. */
  error: string | null;
}

/** `companion`: this computer's phone controller (usePhoneSetupController),
 * which the caller owns because its pairing flow uses the same one. `access`:
 * who is asking (usePairingCodeAccess). */
export function useMyDeviceRows({ companion: c, access }: {
  companion: Pick<PhoneSetupController, "state" | "busy" | "act">;
  access: PairingCodeAccess;
}): MyDeviceRows {
  const advanced = useAdvancedMode();
  const listed = myDevices(useDesktopBridgeStatus());
  const served = useServerSessions(access.mayPair);
  const phones = companionPhones(c.state);
  // this window is the desktop app on its own computer: the list names it even
  // where the server lists no device
  const thisComputer = companionBridge() ? c.state?.discovery?.name || t("settings.thisComputer.title") : null;
  const model = deviceRowsModel({ listed, phones, sessions: served.sessions, current: served.current, thisComputer });

  const phoneById = new Map(phones.map((phone) => [phone.id, phone]));
  const paired: Record<string, PairedPhone> = {};
  for (const [rowKey, phoneId] of Object.entries(model.pairedOn)) {
    const phone = phoneById.get(phoneId);
    if (!phone) continue;
    paired[rowKey] = {
      busy: c.busy,
      view: {
        value: phone.cloudDesktopAccess,
        disabled: c.busy,
        onChange: (next) => void c.act((bridge) => bridge.cloudDesktop(phoneId, next)),
      },
      // what a phone may do with the browser stayed an advanced setting; an
      // older host that does not say is "no"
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
  const signedIn: Record<string, DeviceSession> = {};
  for (const [rowKey, sessionId] of Object.entries(model.signedInOn)) {
    signedIn[rowKey] = { busy: served.ending !== null, onSignOut: () => served.signOut(sessionId) };
  }
  return { devices: model.devices, paired, signedIn, error: served.error };
}
