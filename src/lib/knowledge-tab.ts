// Knowledge tab counts (My profile v2, lot 11 [M-20261207-056]). The rows read the routes that already exist.
// A rule followed by every bot is a custom rule the organization requires or the person saved for all bots (once),
// plus an approval rule saved for all bots. A rule for one bot is not in the count. Both lists missing: no number.

export interface FollowedCustomRule {
  botId: string | null;
  org?: boolean;
}

export interface FollowedApprovalRule {
  botId: string | null;
}

/** How many rules every bot of the person follows. Null when neither list was read. */
export function globalRulesFollowed(input: {
  custom?: ReadonlyArray<FollowedCustomRule> | null;
  approval?: ReadonlyArray<FollowedApprovalRule> | null;
}): number | null {
  if (input.custom == null && input.approval == null) return null;
  const custom = (input.custom ?? []).filter((rule) => rule.org === true || rule.botId === null).length;
  const approval = (input.approval ?? []).filter((rule) => rule.botId === null).length;
  return custom + approval;
}
