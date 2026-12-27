export interface WorkStep {
  step: number;
  status: "done" | "failed";
  at: number;
  label?: string;
}

export interface UnfinishedRun {
  id: string;
  threadId: string;
  title: string;
  steps: WorkStep[];
  failedAt: number;
  paused?: boolean;
  note?: string;
}
