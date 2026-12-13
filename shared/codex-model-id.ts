export const OFFICIAL_CODEX_PROVIDER = "openai";
export const CODEX_PROVIDER_SEPARATOR = "::";
const OFFICIAL_PROVIDER_PREFIX = OFFICIAL_CODEX_PROVIDER + CODEX_PROVIDER_SEPARATOR;

/** Old Codex catalogs stored the built-in provider on rows that now have bare ids. */
export function codexCatalogModelId(id: string): string {
  return id.startsWith(OFFICIAL_PROVIDER_PREFIX) ? id.slice(OFFICIAL_PROVIDER_PREFIX.length) : id;
}
