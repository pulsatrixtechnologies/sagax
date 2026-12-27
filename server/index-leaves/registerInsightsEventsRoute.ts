/** The client events route (POST /api/insights/events), registered where the
 * route lives: server/index.ts imports this leaf and calls the registration
 * once, next to the other boot wiring. The route needs no production deps
 * (server/insights CAPTURE-PLAN, lot A3); the module's test seam is its own
 * factory argument. */
import { createInsightsEventRoutes } from "../routes/insights-events.ts";
import { ROUTES } from "../routes/table.ts";

export function registerInsightsEventsRoute(): void {
  ROUTES.push(createInsightsEventRoutes());
}