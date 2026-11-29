// Night agent eval harness types (#5654): 30-50 real tasks, pass^3 per engine.
// Offline-first: a scripted provider can exercise the runner without live keys.
// Live night passes run on the Azure build VM, never on JC's Mac.

/** One task drawn from a real failure or a redacted thread. */
export type NightTask = {
  id: string;
  /** Short English title for reports. */
  title: string;
  /** Engine ids to run (e.g. claude, grok, openai). Empty = all configured. */
  engines?: string[];
  /** How many independent trials (default 3 for pass^3). */
  trials?: number;
  /** Path under evals/night/tasks/ to the scenario JSON, or an inline fixture id. */
  scenario: string;
  /** Optional notes: which real failure this came from. */
  source?: string;
};

export type NightManifest = {
  version: 1;
  /** Target size of the suite (30-50). */
  targetTasks: number;
  tasks: NightTask[];
};

export type TrialVerdict = {
  taskId: string;
  engine: string;
  trial: number;
  passed: boolean;
  /** Milliseconds wall time for this trial. */
  durationMs: number;
  /** Scorer / judge notes, bounded. */
  detail?: string;
};

export type TaskEngineScore = {
  taskId: string;
  engine: string;
  trials: number;
  passes: number;
  /** True when every trial passed (pass^k with k = trials). */
  passPowerK: boolean;
};

export type NightReport = {
  at: string;
  mode: "offline" | "live";
  engines: string[];
  tasks: number;
  scores: TaskEngineScore[];
  /** Fraction of (task, engine) pairs with pass^k. */
  passPowerKRate: number;
  trials: TrialVerdict[];
};
