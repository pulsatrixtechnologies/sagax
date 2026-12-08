import type { FixedWorksOn } from "../computer/auto-computer.ts";

/** A turn's Works on as computer_select reads it: Auto, or the fixed place. */
export function turnWorksOn(plan: { computer?: FixedWorksOn; browser: boolean; pinned?: string | null }, forced: boolean): { auto: boolean; fixed?: FixedWorksOn } {
  if (forced) return { auto: false, fixed: "cloud" };
  if (plan.computer === undefined) return { auto: true };
  if (plan.computer === "off") return { auto: false, fixed: plan.browser || plan.pinned === "browser" ? "browser" : "off" };
  return { auto: false, fixed: plan.computer };
}
