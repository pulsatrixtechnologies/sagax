import type { BotVisibility, ServerFrame } from "../../shared/wire.ts";
import { parseVisibility, storedVisibility, viewerSees, type Viewer } from "./bot-visibility.ts";

export interface BotDeletionAudience {
  principals: string[];
  visibility: BotVisibility;
}

export function readDeletionAudience(value: unknown): BotDeletionAudience | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { principals, visibility } = value as Record<string, unknown>;
  const parsed = parseVisibility(visibility);
  if (parsed.ok && Array.isArray(principals) && principals.every((id): id is string => typeof id === "string" && id.length > 0)) {
    return { principals, visibility: parsed.visibility };
  }
}

export function captureDeletionAudience(
  visibility: unknown,
  principals: readonly { id: string }[],
  canSee: (id: string) => boolean,
): BotDeletionAudience {
  return { principals: principals.map(({ id }) => id).filter(canSee), visibility: storedVisibility(visibility) };
}

export function deletionFrameFor(
  payload: Record<string, unknown>, viewer: Viewer, viewerId: string | undefined, organization: boolean,
): Extract<ServerFrame, { kind: "bot.erased" }> | null {
  const audience = payload.deletionAudience as BotDeletionAudience | undefined;
  if (typeof payload.botId !== "string") return null;
  if (audience) {
    if (viewerId ? !audience.principals.includes(viewerId) : organization) return null;
    if (!viewerSees(viewer, audience.visibility)) return null;
  } else if (organization || viewerId || viewer.kind !== "all") {
    // Old journals carry no audience. Only an unfiltered solo stream had
    // sight of every bot it could have named.
    return null;
  }
  return { kind: "bot.erased", botId: payload.botId };
}
