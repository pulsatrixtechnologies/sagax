/** A lost rotation response can leave us retrying a spent refresh token.
 * Its refusal says nothing about the live access token. The caller excludes
 * access already refused with a 401 from accessStillUsable. */
export function refreshRefusal(
  code: string | undefined,
  accessStillUsable: () => boolean,
): "keep" | "clear" | "report" {
  if (code === "invalid_client") return "clear";
  if (code === "invalid_grant") return accessStillUsable() ? "keep" : "clear";
  return "report";
}
