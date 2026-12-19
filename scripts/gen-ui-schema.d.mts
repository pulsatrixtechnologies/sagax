export function loadRegistry(): Promise<Record<string, { id: string; labelKey: string; components: { id: string; hideable: boolean; fixed: boolean; labelKey: string }[] }>>;
export function missingLocaleKeys(registry: unknown, en: Record<string, string>, fr: Record<string, string>): string[];
export function renderUiSchemaDoc(registry: unknown, missing: string[]): string;