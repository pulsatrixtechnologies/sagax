/** Only presence flags cross the wire, never the contents of a team's notes. */
export interface TeamOccupancy {
  members?: boolean;
  instructions?: boolean;
  memory?: boolean;
  computer?: boolean;
  /** The team's own model and computer choice (Team settings). */
  settings?: boolean;
}

export type TeamOccupancies = Record<string, TeamOccupancy>;

export function isEmptyTeam(team: TeamOccupancy): boolean {
  return !team.members && !team.instructions && !team.memory && !team.computer && !team.settings;
}
