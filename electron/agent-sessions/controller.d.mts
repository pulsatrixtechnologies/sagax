type SessionEndpoint = { port: number; token: string };
type SessionStatus = { enabled: boolean; failures: string[] };
type RunningSession = { engine: string; native: string; cwd: string; name?: string; startedAt?: number };

export function configureAgentSessionHooks(options: {
  home: string;
  env: NodeJS.ProcessEnv;
  dir: string;
  executable: string;
  script: string;
  endpointFile: string;
  platform: NodeJS.Platform | string;
  enabled: boolean;
}): Promise<string[]>;

export function createAgentSessions(options: {
  dir: string;
  home: string;
  executable: string;
  script: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform | string;
  changed?: (endpoint: SessionEndpoint | null) => void;
  running?: () => Promise<RunningSession[]>;
}): {
  start(): Promise<SessionStatus>;
  set(enabled: boolean): Promise<SessionStatus>;
  endpoint(): SessionEndpoint | null;
  operate(args: unknown, scope: string): Promise<unknown>;
  close(): void;
};
