type SessionEndpoint = { port: number; token: string };
type RunningSession = { engine: string; native: string; cwd: string; name?: string; startedAt?: number };
export function startSessionChannel(options?: {
  known?: { has(id: string): boolean; add(id: string): void };
  running?: () => Promise<RunningSession[]>;
}): Promise<{
  hook: SessionEndpoint;
  app: SessionEndpoint;
  refresh(): Promise<void>;
  operate(args: unknown, scope: string): unknown;
  close(): void;
}>;
export function requestSessionChannel(endpoint: SessionEndpoint, route: "app" | "hook", body: object): Promise<unknown>;
