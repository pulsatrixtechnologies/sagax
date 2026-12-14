import { useEffect, useMemo } from "react";
import { recordCardLanguage } from "@/lib/record-cards";
import { detailRouteMissing, recordDetailPath } from "@/lib/record-detail";
import { api } from "@/state/store";
import type { RecordRef } from "../../../../shared/record-cards";
import { useDetailSections } from "../useDetailSections";
import {
  omittedRows, parseProjectBudget, parseProjectPhases, parseProjectSchedule, parseProjectTickets,
  PROJECT_PAGE_CAP, PROJECT_ROW_CAP, PROJECT_SECTIONS, type ProjectSection,
} from "./project-model";

type PageReader = (page: number) => Promise<unknown>;
const parsers = { phases: parseProjectPhases, tickets: parseProjectTickets, schedule: parseProjectSchedule };

export async function readProjectRows<T extends { id: string }>(read: PageReader, parse: (raw: unknown) => T[]) {
  const rows = new Map<string, T>();
  const seen = new Set<string>();
  let page = 1;
  let total: number | undefined;
  for (let requests = 0; requests < PROJECT_PAGE_CAP; requests += 1) {
    const raw = await read(page);
    if (!raw || typeof raw !== "object" || !("lines" in raw) || !Array.isArray(raw.lines)) throw new Error("Invalid project detail");
    const count = "total" in raw ? raw.total : undefined;
    if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) total = count;
    for (const row of parse(raw)) {
      seen.add(row.id);
      if (rows.size < PROJECT_ROW_CAP) rows.set(row.id, row);
    }
    const next = "next" in raw ? raw.next : null;
    if (next === null || next === undefined) return { rows: [...rows.values()], omitted: omittedRows(Math.max(total ?? 0, seen.size), rows.size), truncated: false };
    if (typeof next !== "number" || !Number.isSafeInteger(next) || next <= page) throw new Error("Invalid project page");
    if (rows.size >= PROJECT_ROW_CAP) break;
    page = next;
  }
  return { rows: [...rows.values()], omitted: omittedRows(total, rows.size), truncated: total === undefined || total <= rows.size };
}

async function readProjectSection(record: RecordRef, section: ProjectSection, fresh: boolean) {
  const read = (page: number) => api<unknown>(recordDetailPath(record, { section, page, fresh: fresh ? 1 : undefined }));
  if (section === "view") {
    const budget = parseProjectBudget(await read(1));
    if (!budget) throw new Error("Invalid project summary");
    return { section, budget } as const;
  }
  if (section === "phases") return { section, ...await readProjectRows(read, parsers.phases) } as const;
  if (section === "tickets") return { section, ...await readProjectRows(read, parsers.tickets) } as const;
  return { section, ...await readProjectRows(read, parsers.schedule) } as const;
}

export function isProjectRecord(record: RecordRef): boolean {
  return record.kind === "project" && /(?:^|_)cw_psa_project$/.test(record.product);
}

export function useProjectDetail({ product, kind, id }: RecordRef, enabled: boolean, stamp?: string) {
  const lang = recordCardLanguage();
  const source = useMemo(() => enabled ? { token: {}, record: { product, kind, id }, lang, space: "project", stamp } : undefined,
    [product, kind, id, enabled, lang, stamp]);
  const { section, want, refresh } = useDetailSections(source, readProjectSection, (error) => detailRouteMissing(error) ? "refused" : "failed", () => {});
  const summary = section("view");
  // The card stays until the summary is actually known. A missing section, a
  // read still in flight, or a console that does not serve this kind is not
  // a project view yet; a page or a real failure is (#6322).
  const canRead = Boolean((summary?.page || summary?.error) && !summary?.refused);
  useEffect(() => { if (source) want(["view"]); }, [source, want]);
  useEffect(() => { if (source && canRead) want(PROJECT_SECTIONS.slice(1)); }, [source, want, canRead]);
  return { section, refresh, available: canRead };
}

export type ProjectDetail = ReturnType<typeof useProjectDetail>;
