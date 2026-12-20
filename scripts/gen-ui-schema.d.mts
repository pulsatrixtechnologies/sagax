import type { UI_SCHEMA } from "../src/lib/ui-schema/registry";

type Registry = typeof UI_SCHEMA;
export function loadRegistry(): Promise<Registry>;
export function missingLocaleKeys(registry: Registry, en: Record<string, string>, fr: Record<string, string>): string[];
export function renderUiSchemaDoc(registry: Registry, missing: string[]): string;
