import { openApiScope, type OpenApiStore } from "../mcp/openapi-connector.ts";
import { installService } from "../mcp/service-install.ts";
import type { PersonConnections } from "../people/person-connections.ts";
import type { OpenApiInternalDeps } from "../routes/openapi-internal.ts";
import type { PersonalSkills } from "../skills/personal-skills.ts";

export function personalIntegrationDeps(deps: {
  organization(): boolean;
  vaultPrincipalForThread(threadId: string): string | null;
  localPrincipalId(): string;
  openApiToolsEnv(botId: string, threadId: string): unknown;
  openApiStore: OpenApiStore;
  personalSkills: PersonalSkills;
  personConnections: PersonConnections;
  stdioRelay: { closePerson(person: string, name: string): void };
}) {
  const { organization, openApiStore, personConnections } = deps;
  const openApi: OpenApiInternalDeps = {
    organization,
    record({ botId, threadId }) {
      if (!deps.openApiToolsEnv(botId, threadId)) return null;
      const org = organization();
      const scope = openApiScope(org, org ? deps.vaultPrincipalForThread(threadId) : null);
      return scope ? openApiStore.read(scope) : null;
    },
  };
  const integrations = {
    installService(principal: string | null, name: string, spec: string, check?: true) {
      const scope = openApiScope(organization(), principal);
      const person = principal ?? deps.localPrincipalId();
      return scope && person ? installService(openApiStore, deps.personalSkills, scope, person, name, spec, check) : { error: "No personal account." };
    },
    clearPersonalRedirect: (person: string, name: string) => personConnections.clearRedirect(person, name),
    setPersonalMcpEnabled: (person: string, name: string, enabled: boolean) => personConnections.setEnabled(person, name, enabled),
    removePersonalMcpServer: (person: string, name: string) => { personConnections.remove(person, name); },
    closePersonalStdio: (person: string, name: string) => deps.stdioRelay.closePerson(person, name),
    personalMcpServer(person: string, name: string) {
      try { return personConnections.servers(person)[name]; } catch { return undefined; }
    },
  };
  return { openApi, integrations };
}
