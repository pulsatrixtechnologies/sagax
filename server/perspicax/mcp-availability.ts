export type PerspicaxUnavailableReason = "not_held" | "no_session" | "unreachable" | "rate_limited" | "no_delegation" | "unknown_speaker";

/** Why a profile is not mounted, as the system note and the activity row say it. */
export const PERSPICAX_UNAVAILABLE_WHY: Record<PerspicaxUnavailableReason, string> = {
  not_held: "Perspicax did not authorize the account's main MCP connection",
  no_session: "the person speaking has no live Perspicax sign-in on this server",
  unreachable: "Perspicax could not be reached",
  rate_limited: "Perspicax is rate limiting this server; try again in a minute",
  no_delegation: "the person it runs as has no recent sign-in to Sagax, so Perspicax gave this run no access in their name; once they sign in to Sagax again (web, desktop or phone), the next run gets it",
  unknown_speaker: "the person speaking is not known to Perspicax",
};

/** The sentence shown for an unavailable profile. Prefers Perspicax's own
 * error_description when the exchange returned not_held with one. */
export function perspicaxUnavailableWhy(reason: PerspicaxUnavailableReason, detail?: string): string {
  if (reason === "not_held" && detail) return detail;
  return PERSPICAX_UNAVAILABLE_WHY[reason];
}

/** The activity row when one reason left the connection out of a turn. A rate
 * limit says its sentence, so the person knows to wait; the other reasons
 * keep their code. A not_held detail from Perspicax is shown when present. */
export function perspicaxUnavailableRow(names: readonly string[], speakerName: string, reason: PerspicaxUnavailableReason, detail?: string): string {
  const head = `Perspicax: ${names.join(", ")} unavailable for ${speakerName}`;
  if (reason === "rate_limited") return `${head}: ${PERSPICAX_UNAVAILABLE_WHY.rate_limited}`;
  if (reason === "not_held" && detail) return `${head}: ${detail}`;
  return `${head} (${reason})`;
}

export interface PerspicaxMountedConnection { name: "Perspicax" }

export interface PerspicaxTurnPlan {
  mounted: PerspicaxMountedConnection[];
  unavailable: Array<{ name: string; reason: PerspicaxUnavailableReason; detail?: string }>;
}
