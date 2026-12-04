// Who may make a one-time pairing code here, and whether this server hands
// any out. Asked once by the Devices page (Settings > Computer > Devices,
// #6086), which draws the "Pairing code" way to add a device only where it can
// work, and gives the answer to the code form (ServerPairingCard) and to the
// device list (the sessions a device holds). One answer, so the page never
// offers a choice that opens on a refusal or on nothing.
import { useEffect, useState } from "react";

import { api } from "@/state/store";
import { isOwnerOrAdmin, readSessionState, type SessionState } from "../lib/session";
import { readMembership } from "../lib/membership";
import { loadPerspicaxOrg } from "../lib/perspicax-org";

/** The server's owner on its own machine, or an admin session, may pair
 * devices; a chat-only session must not even see the offer. */
export function canPairDevices(state: SessionState | null): boolean {
  return isOwnerOrAdmin(state);
}

/** Pairing codes are for a solo or local server. An organisation signs people
 * in with OAuth: a Perspicax link that is present (not missing) or a portal
 * membership. pairingCodes false is the hosted workspace's own answer. */
export function pairingCodesOffered(input: {
  pairingCodes: boolean;
  authority: "local" | "portal";
  perspicaxLinked: boolean;
}): boolean {
  if (input.perspicaxLinked || input.authority === "portal") return false;
  return input.pairingCodes;
}

export interface PairingCodeAccess {
  /** Null until the server said who is asking. */
  session: SessionState | null;
  /** This session may make a code and see the sessions devices hold. */
  mayPair: boolean;
  /** This server hands out pairing codes (not an organization's, not a hosted workspace's). */
  offered: boolean;
}

/** What is known before the server answered: nobody, and codes as an older
 * server means them (on). Tests and the gallery start from another answer. */
export interface PairingCodeAccessSeed {
  session?: SessionState | null;
  pairingCodes?: boolean;
  authority?: "local" | "portal";
  perspicaxLinked?: boolean;
}

export function pairingCodeAccess(seed: PairingCodeAccessSeed = {}): PairingCodeAccess {
  const session = seed.session ?? null;
  return {
    session,
    mayPair: canPairDevices(session),
    offered: pairingCodesOffered({ pairingCodes: seed.pairingCodes ?? true, authority: seed.authority ?? "local", perspicaxLinked: seed.perspicaxLinked ?? false }),
  };
}

/** The "Pairing code" way to add a device is drawn only where it works: a
 * session that may make a code, on a server that hands them out. */
export function pairingCodeShown(access: PairingCodeAccess): boolean {
  return access.mayPair && access.offered;
}

/** Reads the session, then what the server says about pairing codes. Nothing
 * is offered until both answers are in (a choice must not show and then go),
 * and a session that cannot be read stays "nobody". */
export function usePairingCodeAccess(seed: PairingCodeAccessSeed = {}): PairingCodeAccess {
  const [session, setSession] = useState<SessionState | null>(seed.session ?? null);
  const [pairingCodes, setPairingCodes] = useState(seed.pairingCodes ?? true);
  const [authority, setAuthority] = useState<"local" | "portal">(seed.authority ?? "local");
  const [linked, setLinked] = useState(seed.perspicaxLinked ?? false);
  // a seeded session is an answer already (tests, the gallery)
  const [settled, setSettled] = useState(seed.session != null);

  useEffect(() => {
    let cancelled = false;
    void readSessionState().then(async (state) => {
      if (cancelled) return;
      if (state.kind === "loopback" || state.kind === "session") {
        // a config that cannot be read means what an older server's means (codes on)
        const [config, org] = await Promise.allSettled([api("/api/config"), loadPerspicaxOrg()]);
        if (cancelled) return;
        if (config.status === "fulfilled") {
          const membership = readMembership(config.value);
          setPairingCodes(membership.pairingCodes);
          setAuthority(membership.authority);
        }
        if (org.status === "fulfilled" && org.value && org.value.link.state !== "missing") setLinked(true);
      }
      setSession(state);
      setSettled(true);
    });
    return () => { cancelled = true; };
  }, []);

  const access = pairingCodeAccess({ session, pairingCodes, authority, perspicaxLinked: linked });
  return settled ? access : { ...access, mayPair: false, offered: false };
}
