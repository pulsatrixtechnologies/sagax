export type KeptFile = {
  id: string;
  computerId: string;
  computer: string;
  botId: string;
  name: string;
  folder: string;
  bytes: number;
  reason: "disk" | "protected" | "legacy" | "rule" | "access" | "other";
  detail?: string;
  saved: boolean;
  queued: boolean;
  again: boolean;
  asleep: boolean;
  busy: boolean;
};
