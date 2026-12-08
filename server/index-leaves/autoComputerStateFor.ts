// @ts-nocheck
/** autoComputerStateFor (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createAutoComputerStateFor(getHost: () => Host): any {
function autoComputerStateFor(decision: WorkplaceDecision, worksOn: { auto: boolean; fixed?: FixedWorksOn }, routine: boolean, start: AutoStart | null, browserAvailable: boolean, computers?: readonly { key: string; name: string; platform: string; online: boolean; access: "always" | "ask" | "never" }[], device?: string | null, orderPin?: { tokens: readonly string[]; kind: "asked" | "routine" | "unasked" } | null, places?: readonly AutoComputerTarget[] | null) {
  const host = getHost();

  if (host.IDENTITY.kind !== "perspicax" || !decision.principal) return null;
  if (decision.reason === "no-person" || decision.reason === "unknown") return null;
  const desktopMounted = worksOn.auto && host.desktopBridges.connected(decision.principal);
  // The start follows the decision: a computer place only when the turn
  // really landed on the person's computer.
  const onDesktop = decision.target === "user-desktop";
  const selected: AutoComputerTarget | null = !worksOn.auto ? null
    : start?.target && (start.target === "this_computer" || start.target === "local_vm") === onDesktop ? start.target
    : decision.target === "user-sandbox" ? "cloud" : null;
  return {
    auto: worksOn.auto,
    ...(worksOn.fixed ? { fixed: worksOn.fixed } : {}),
    selected,
    routine,
    sandboxConfigured: Boolean(host.userSandbox),
    desktopMounted,
    browserAvailable,
    // The person's own computers, and the one their words named
    // (M-20261129-036): computer_select lists them and answers for that one.
    ...(computers?.length ? { computers: [...computers] } : {}),
    ...(device ? { device } : {}),
    // The order picked this computer. A name the person said is not this flag
    // (M-20261129-036): that machine never falls back. The tokens and the kind
    // let the one move pick the next entry (Ask only when the person asked).
    ...(orderPin?.tokens.length ? { fromOrder: true, order: [...orderPin.tokens], orderKind: orderPin.kind } : {}),
    ...(places?.length ? { places: [...places] } : {}),
  };

}
  return autoComputerStateFor;
}
