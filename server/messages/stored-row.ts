export interface StoredRow {
  thread_id?: string;
  id?: string;
  json: string;
  sealed?: Uint8Array | null;
  key_id?: string | null;
}
