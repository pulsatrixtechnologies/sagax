import { chatCapable } from "./local-model-engines.ts";

type DownloadKey = { targetId: string; endpointId: string; operationId: string };
export type PullCapability = "unsupported" | "pull" | "cancellable";

type DownloadStatus =
  | { phase: "unsupported" | "transferring" | "unobserved" | "verifying" | "ready" | "cancelled" }
  | { phase: "failed"; reason: "diskFull" | "other" };

export type ModelDownload = DownloadKey & {
  model: string;
  capability: PullCapability;
} & DownloadStatus;

// Published models have already passed the endpoint's model ID and embedding filters.
type PublishedCatalog = {
  id: string;
  models: readonly string[];
  details?: Record<string, { ready?: boolean; capabilities?: readonly string[] }>;
};

export type DownloadEvent = DownloadKey & (
  | { type: "stopWatching" | "cancelConfirmed" | "completed" }
  | { type: "failed"; reason: "diskFull" | "other" }
  | { type: "catalog"; catalog: PublishedCatalog }
);

export function modelDownload(key: DownloadKey, model: string, capability: PullCapability): ModelDownload {
  return { ...key, model, capability, phase: capability === "unsupported" ? "unsupported" : "transferring" };
}

export function updateDownload(state: ModelDownload, event: DownloadEvent): ModelDownload {
  if (event.targetId !== state.targetId || event.endpointId !== state.endpointId ||
      event.operationId !== state.operationId) return state;

  if (state.phase === "verifying" && event.type === "catalog") {
    const { catalog } = event;
    if (catalog.id !== state.endpointId || !catalog.models.includes(state.model)) return state;
    const details = catalog.details?.[state.model];
    return details?.ready !== false && chatCapable(details) ? { ...state, phase: "ready" } : state;
  }

  // A detached observer can still receive the actual outcome from the host.
  if (state.phase !== "transferring" && state.phase !== "unobserved") return state;
  switch (event.type) {
    case "stopWatching":
      return { ...state, phase: "unobserved" };
    case "cancelConfirmed":
      return state.capability === "cancellable" ? { ...state, phase: "cancelled" } : state;
    case "completed":
      return { ...state, phase: "verifying" };
    case "failed":
      return { ...state, phase: "failed", reason: event.reason };
    case "catalog":
      return state;
  }
}
