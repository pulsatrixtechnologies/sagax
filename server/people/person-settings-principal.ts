const PRINCIPAL = /^[a-z0-9][a-z0-9_-]{0,80}$/;

/** The person's id as a file name, or null. */
export function personSettingsPrincipal(principalId: string | null | undefined): string | null {
  const id = principalId?.trim().toLowerCase() ?? "";
  return PRINCIPAL.test(id) ? id : null;
}
