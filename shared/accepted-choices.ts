/** [M-20261211-005] Speed and thinking stay the choices the provider accepts
 * for the selected model. A saved favourite that is no longer accepted
 * stays visible and is not applied. */

export type ChoiceKind = "speed" | "thinking";

export interface ListedChoice {
  id: string;
  kind: ChoiceKind;
}

export interface ShownChoice extends ListedChoice {
  /** Set when this saved favourite is no longer accepted. */
  unavailable?: true;
}

export interface AcceptedChoiceResult {
  choices: ShownChoice[];
  /** The saved id when the provider still accepts it. Null when it does not. */
  applied: string | null;
  /** True when a saved favourite was kept visible and not applied. */
  refused: boolean;
}

/** Filter to what this provider accepts for the selected model. A saved
 * favourite outside that set stays in the list as unavailable. It is not
 * applied, and it is not replaced by a silent default. */
export function acceptedChoices(
  offered: readonly ListedChoice[],
  acceptedIds: readonly string[],
  savedId: string | null,
): AcceptedChoiceResult {
  const accepted = new Set(acceptedIds);
  const choices: ShownChoice[] = [];
  for (const row of offered) {
    if (!accepted.has(row.id)) continue;
    choices.push({ ...row });
  }
  if (savedId && !choices.some((row) => row.id === savedId)) {
    const kind = offered.find((row) => row.id === savedId)?.kind ?? "thinking";
    choices.push({ id: savedId, kind, unavailable: true });
  }
  const savedAccepted = Boolean(savedId && accepted.has(savedId));
  return {
    choices,
    applied: savedAccepted && savedId ? savedId : null,
    refused: Boolean(savedId) && !savedAccepted,
  };
}

/** The Fast switch for the selected model. A saved fast model the provider
 * no longer accepts stays on screen, off, and is not applied. The model
 * in use is not itself a saved fast favourite. */
export function speedControl(input: { accepted: boolean; savedFast: string | null }): { show: boolean; unavailable: boolean } {
  if (input.accepted) return { show: true, unavailable: false };
  if (input.savedFast) return { show: true, unavailable: true };
  return { show: false, unavailable: false };
}

/** Auto keeps a separate quick-task model. That model is not a speed the
 * selected model rejected. Speed is the selected model's own support. */
export function speedMenu(input: { autoOn: boolean; modelAcceptsSpeed: boolean; savedFast: string | null }): { show: boolean; unavailable: boolean } {
  if (input.autoOn) return { show: false, unavailable: false };
  return speedControl({ accepted: input.modelAcceptsSpeed, savedFast: input.savedFast });
}

/** The effort or speed line: the saved id stays when it is no longer accepted. */
export function savedChoiceState(acceptedIds: readonly string[], saved: string | undefined): { applied?: string; unavailableId?: string } {
  const decision = acceptedChoices(
    acceptedIds.map((id) => ({ id, kind: "thinking" })),
    acceptedIds,
    saved ?? null,
  );
  if (decision.refused && saved) return { unavailableId: saved };
  return decision.applied ? { applied: decision.applied } : {};
}
