import { actionObject } from "../../../../shared/page-actions.ts";
import type { PerspicaxRoutineSession, PerspicaxToolAnswer } from "../../../../server/perspicax/perspicax-mcp.ts";

export function pageActionsProduct() {
  const rows: Record<number, Record<string, string>> = {
    17: { notes: "Vérification de la connexion au bureau." },
    42: { summary: "Imprimante du deuxième étage" },
  };
  let writes = 0;
  let drop = false;
  const call = async (name: string, args: Record<string, unknown>): Promise<PerspicaxToolAnswer> => {
    const id = Number(args.id);
    const row = rows[id];
    if (name === "api_list") return { ok: true, isError: false, value: { apis: [{ id: "cw_psa_service" }, { id: "cw_psa_time" }] } };
    if (!row) return { ok: true, isError: true, value: { code: "not_found" } };
    if (name === "cw_psa_query") return { ok: true, isError: false, value: { items: [{ ...row, id }] } };
    const expected = actionObject(args.expect) ?? {};
    const mismatches = Object.entries(expected).filter(([field, value]) => row[field] !== value)
      .map(([field, value]) => ({ field, expected: value, actual: row[field] ?? null }));
    if (mismatches.length) return { ok: true, isError: true, value: { code: "params_invalid", details: { mismatches } } };
    for (const [field, value] of Object.entries(actionObject(args.set) ?? {})) {
      if (typeof value === "string") row[field] = value;
    }
    writes++;
    if (drop) {
      drop = false;
      throw new Error("Response lost after writing");
    }
    return { ok: true, isError: false, value: { ok: true, action: "update", results: [{ id, body: { ...row }, sent: true, status: 200, ok: true }] } };
  };
  const properties = { resource: { type: "string" }, id: { type: "integer" }, action: { enum: ["update"] }, fields: { type: "array" }, set: { type: "object" }, expect: { type: "object" } };
  const tools = new Set(["api_list", "cw_psa_query", "cw_psa_write"]);
  const session: PerspicaxRoutineSession = { tools, readOnly: new Set(["cw_psa_query"]), schemas: new Map([...tools].map((tool) => [tool, { properties }])), call, callExact: call };
  return {
    session, writes: () => writes,
    changeDirectly: (id: number, field: string, value: string) => { rows[id]![field] = value; },
    dropResponse: () => { drop = true; },
  };
}
