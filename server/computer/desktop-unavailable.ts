interface DesktopStatus {
  launchedByDesktopApp(): boolean;
  readCuaUnavailableReason(): string | null;
}

/** Explain a missing choice without suggesting a panel that cannot offer it. */
export function desktopUnavailable(host: DesktopStatus): string {
  if (!host.launchedByDesktopApp()) {
    return "The Sagax desktop app did not start this server, so it could not share this computer. Open Sagax on this computer or choose another destination.";
  }
  const reason = host.readCuaUnavailableReason();
  if (!reason) return "The desktop app has not provided a usable connection to this computer yet. Check permissions and restart Sagax.";
  return `The desktop app cannot share this computer yet. ${reason}`;
}
