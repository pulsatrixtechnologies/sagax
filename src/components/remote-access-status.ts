// What the Devices page says about remote access to this computer
// (Settings > Permissions > My devices, #6086), kept apart from its JSX so each rule
// can be read and tested alone: the short status beside "Add a device", the
// state of the private network (Tailscale), the name of the way in a pairing
// uses, and the addresses a device can dial.
import { t } from "@/lib/i18n";
import type { CompanionState, PhoneSetupController } from "./PhoneSetupFlow";

export interface CompanionPanelStatus {
  label: string;
  good: boolean;
}

export interface TailscalePairingStatus {
  kind: "unchecked" | "unavailable" | "magicdns" | "ready" | "error";
  title: string;
  detail: string;
}

export function deriveTailscalePairingStatus(
  state: Pick<CompanionState, "enabled" | "tailscale" | "tailnetName" | "error">,
  routeAvailable: boolean,
): TailscalePairingStatus {
  if (state.error) {
    return {
      kind: "error",
      title: t("remote.status.attention"),
      detail: state.error,
    };
  }
  if (routeAvailable && state.tailnetName) {
    return {
      kind: "ready",
      title: t("remote.tailscale.ready", { name: state.tailnetName }),
      detail: t("remote.tailscale.readyDetail"),
    };
  }
  if (state.tailscale) {
    return {
      kind: "magicdns",
      title: t("remote.tailscale.magicDns"),
      detail: t("remote.tailscale.magicDnsDetail"),
    };
  }
  if (state.enabled) {
    return {
      kind: "unavailable",
      title: t("remote.tailscale.notConnected"),
      detail: t("remote.tailscale.notConnectedDetail"),
    };
  }
  return {
    kind: "unchecked",
    title: t("remote.tailscale.already"),
    detail: t("remote.tailscale.alreadyDetail"),
  };
}

export function pairingSurfaceCopy(
  route: Pick<PhoneSetupController, "localFallback" | "tailscaleFallback">,
): { title: string; subtitle: string } {
  if (route.tailscaleFallback) {
    return {
      title: t("remote.pairing.tailscale.title"),
      subtitle: t("remote.pairing.tailscale.subtitle"),
    };
  }
  if (route.localFallback) {
    return {
      title: t("remote.pairing.wifi.title"),
      subtitle: t("remote.pairing.wifi.subtitle"),
    };
  }
  return {
    title: t("remote.pairing.https.title"),
    subtitle: t("remote.pairing.https.subtitle"),
  };
}

export function deriveCompanionPanelStatus(
  state: Pick<CompanionState, "enabled" | "devices" | "error">,
): CompanionPanelStatus | null {
  if (state.error) return { label: t("remote.status.attention"), good: false };
  if (!state.enabled) return { label: t("remote.status.off"), good: false };
  const pairedCount = state.devices.length;
  if (!pairedCount) return null;
  return {
    label: pairedCount === 1 ? t("remote.status.pairedOne") : t("remote.status.pairedMany", { count: pairedCount }),
    good: true,
  };
}

function endpointHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export interface ConnectionRoute { label: string; value: string }

/** The addresses a device can dial to reach this computer: the secure route
 * first, then Tailscale, the local network, the nearby name and any other
 * address the host holds, each with its port. */
export function connectionRoutes(state: Pick<CompanionState, "port" | "tailnetName" | "tailscale" | "lan" | "discovery" | "addresses" | "endpoints">): ConnectionRoute[] {
  const hosted = state.endpoints?.find((endpoint) => endpoint.kind === "hosted");
  return [
    hosted ? { label: t("remote.connection.secureRoute"), value: endpointHost(hosted.url) } : null,
    state.tailnetName ? { label: "Tailscale", value: `${state.tailnetName}:${state.port}` } : null,
    state.lan ? { label: t("remote.connection.wifi"), value: `${state.lan}:${state.port}` } : null,
    state.discovery?.name ? { label: t("remote.connection.discovery"), value: `${state.discovery.name}:${state.port}` } : null,
    ...(state.addresses ?? [])
      .filter((address) => address !== state.lan && address !== state.tailscale)
      .map((address, index): ConnectionRoute => ({ label: t("remote.connection.localRoute", { index: index + 1 }), value: `${address}:${state.port}` })),
  ].filter((route): route is ConnectionRoute => Boolean(route));
}

/** With neither the secure route nor Tailscale, this computer answers on the
 * local network only: the page says so under the addresses. */
export function reachableOnlyLocally(state: Pick<CompanionState, "enabled" | "tailscale" | "endpoints">): boolean {
  return Boolean(state.enabled && !state.tailscale && !state.endpoints?.some((endpoint) => endpoint.kind === "hosted"));
}
