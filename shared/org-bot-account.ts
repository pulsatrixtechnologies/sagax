// An organization account for bots (D-20261207-039, -045): a sign-in an
// administrator already made on this server, named by the organization in
// the Perspicax console, that pays the routines of the bots it names
// (D-20261207-042). Which sign-ins can be named: the engines a person signs
// in to with their own subscription on an organization server (a login
// folder the engine reads for a turn nobody started). A key, an address, this
// computer and the bots link cannot: they are no sign-in of a person here.
// server/engines/engine-credentials.test.ts holds this list to
// subscriptionDriver; shared/provider-catalog.ts announces it on each
// connection (M-20261130-015: one list of providers).

/** The engines whose sign-in an organization can name for bots' routines. */
export const ORG_BOT_ACCOUNT_DRIVERS = ["claudeAgent", "codex", "grokAgent", "kimiAgent"] as const;
export type OrgBotAccountDriver = (typeof ORG_BOT_ACCOUNT_DRIVERS)[number];

export function orgBotAccountDriver(driver: string | null | undefined): driver is OrgBotAccountDriver {
  return (ORG_BOT_ACCOUNT_DRIVERS as readonly string[]).includes(driver ?? "");
}

/** Whether a connection of the provider list can be named for bots: a
 * sign-in (an account, not a key) of one of those engines, on an
 * organization server. */
export function connectionServesBots(input: { place: string; kind: string; driver?: string | null }): boolean {
  return input.place === "organization" && input.kind === "account" && orgBotAccountDriver(input.driver);
}
