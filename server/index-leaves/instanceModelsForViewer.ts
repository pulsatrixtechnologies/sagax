// @ts-nocheck
/** The model catalog a viewer sees on one engine: the engine's own list,
 * plus their pi model servers, plus their
 * computer's models. Same overlays as instancesForViewer, kept sync so
 * requireAvailableModel can use it (#5930). */
export type Host = Record<string, any>;

export function createInstanceModelsForViewer(getHost: () => Host): any {
  function instanceModelsForViewer(
    instance: { driverKind?: string; models: { default: string; options: Array<{ id: string }> } },
    person: string | null,
  ) {
    const host = getHost();
    const servers = typeof host.piModelServersSync === "function" ? host.piModelServersSync(person) : [];
    const withServers = host.overlayModelServers([instance], servers)[0] ?? instance;
    if (!host.desktopLocalModels?.overlay) {
      return withServers.models;
    }
    return host.desktopLocalModels.overlay([withServers], person)[0]?.models ?? withServers.models;
  }
  return instanceModelsForViewer;
}
