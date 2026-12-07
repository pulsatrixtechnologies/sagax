import { harnessHome } from "../../env-path.ts";

/** Grok's own home: `$GROK_HOME`, else `~/.grok`. Its grok.com sign-in,
 * config and catalog all live here. */
export function grokHome(env: Record<string, string | undefined> = process.env): string {
  return env.GROK_HOME || harnessHome("grok", env);
}
