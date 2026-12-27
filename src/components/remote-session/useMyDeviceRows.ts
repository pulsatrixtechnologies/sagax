// The person's one device list, ready to draw (#6086): the rows
// (my-device-rows.ts), what each paired phone may do, and the session each
// device holds, with the actions bound. The Devices page
// (Settings > Computer > Devices) draws it with MyDevicesList; any other view of
// the person's own computers and sessions takes the same hook and the same
// rows, so a device reads the same everywhere and is managed in one way.
import { useEffect, useState } from "react";

import { companionBridge, type PhoneSetupController } from "@/components/PhoneSetupFlow";
import { myDevices, useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { api } from "@/state/store";
import type { DeviceListRow, DeviceSession, PairedPhone } from "./MyDevicesList";
import { companionPhones, deviceRowsModel, type ServerSession } from "./my-device-rows";

interface ServerSessions {
  addSession: (session: ServerSession) => void;
  /** The person's own sessions on this server. */
  sessions: ServerSession[];
  /** This window's session, null on the server's own computer. */
  current: string | null;
  error: string | null;
  loading: boolean;
  /** The session being signed out. */
  ending: string | null;
  signOut: (id: string) => void;
}

/** The signed-in devices the server lists for this person. */
function useServerSessions(enabled: boolean): ServerSessions {
  const [sessions, setSessions] = useState<ServerSession[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [ending, setEnding] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api<{ current: string | null; sessions: ServerSession[] }>("/api/me/sessions", { signal })
      .then((body) => {
        if (signal.aborted) return;
        setCurrent(typeof body?.current === "string" ? body.current : null);
        // An authorization can finish before this initial list arrives.
        const loaded = Array.isArray(body?.sessions) ? body.sessions : [];
        setSessions(items => [...loaded, ...items.filter(item => !loaded.some(row => row.id === item.id))]);
      })
      .catch(() => {
        if (!signal.aborted) setError(t("myDevices.sessions.loadFailed"));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [enabled]);

  const signOut = (id: string) => {
    setEnding(id);
    void api(`/api/me/sessions/${encodeURIComponent(id)}`, { method: "DELETE" })
      .then(() => {
        setSessions((items) => items.filter((session) => session.id !== id));
        setError(null);
      })
      .catch(() => setError(t("myDevices.sessions.signOutFailed")))
      .finally(() => setEnding(null));
  };

  const addSession = (session: ServerSession) => {
    setSessions(items => [...items.filter(item => item.id !== session.id), session]);
  };
  return { addSession, sessions, current, error, loading, ending, signOut };
}

export interface MyDeviceRows {
  addSession: (session: ServerSession) => void;
  devices: DeviceListRow[];
  /** By row key: what the phone paired to this computer may do, and its unpairing. */
  paired: Record<string, PairedPhone>;
  /** By row key: the session that device holds, and its sign-out. */
  signedIn: Record<string, DeviceSession>;
  /** Why the sessions could not be read or ended. */
  error: string | null;
  loading: boolean;
  /** The server offered a bridge. A solo server has none, and keeps today's list. */
  hasBridge: boolean;
  /** The saved order, or null until the person moves a row. */
  order: readonly string[] | null;
}

/** `companion`: this computer's phone controller (usePhoneSetupController),
 * which the caller owns because its pairing flow uses the same one. */
export function useMyDeviceRows(c: Pick<PhoneSetupController, "state" | "busy" | "act">, currentComputerOnly = false): MyDeviceRows {
  const advanced = useAdvancedMode();
  const bridge = useDesktopBridgeStatus();
  const devices = myDevices(bridge);
  const listed = currentComputerOnly ? devices.filter((device) => device.current && device.kind === "computer") : devices;
  const served = useServerSessions(!currentComputerOnly);
  const phones = companionPhones(c.state);
  // this window is the desktop app on its own computer: the list names it even
  // where the server lists no device
  const thisComputer = companionBridge() || currentComputerOnly
    ? c.state?.discovery?.name || t("settings.thisComputer.title")
    : null;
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
  return { addSession: served.addSession, devices: model.devices, paired, signedIn, error: served.error, loading: served.loading, hasBridge: bridge !== null, order: bridge?.order ?? null };
}
