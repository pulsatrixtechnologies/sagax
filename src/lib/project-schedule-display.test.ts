import { describe, expect, it } from "vitest";
import type { RecordCard } from "../../shared/record-cards";
import { projectScheduleDisplay } from "./project-schedule-display";

const ref = (kind: string, id: string) => ({ product: "nimbus_desk", kind, id });
const card = (kind: string, title: string): RecordCard => ({
  product: { id: "nimbus_desk", name: "Nimbus Desk" },
  kind: { id: kind, name: kind },
  id: "1",
  number: title,
  title,
  notes: { state: "none", items: [], more: false },
  cached: false,
});
const name = "Acme / Observatory / Rollout / Check TCP/IP / DNS";
const projectBooking = { ...card("schedule_entry", name), chips: [{ label: "P", tone: "open" as const }] };

describe("project schedule display", () => {
  it("prefers the linked ticket's summary and structured ancestry", () => {
    const company = ref("company", "2");
    const project = ref("project", "3");
    const phase = ref("phase", "4");
    const ticket: RecordCard = {
      ...card("project_ticket", "Calibrate the mirror"),
      company: { name: "Acme / North", ref: company },
      fields: [
        { label: "Projet", value: "Nimbus upgrade", type: "ref", ref: project },
        { label: "Phase", value: "Verification", type: "ref", ref: phase },
      ],
    };
    expect(projectScheduleDisplay(projectBooking, ticket)).toEqual({
      fullName: name,
      task: "Calibrate the mirror",
      company: "Acme / North",
      trail: [
        { label: "Acme / North", ref: company },
        { label: "Nimbus upgrade", ref: project },
        { label: "Verification", ref: phase },
      ],
    });
  });

  it("uses the structured labels that are available and fills gaps from the schedule name", () => {
    const ticket = { ...card("project_ticket", "Calibrate the mirror"), fields: [{ label: "Projet", value: "Nimbus upgrade" }] };
    expect(projectScheduleDisplay(projectBooking, ticket)?.trail).toEqual([
      { label: "Acme" }, { label: "Nimbus upgrade" }, { label: "Rollout" },
    ]);
  });

  it("falls back to the linked field, then the name, without splitting slashes in the task", () => {
    const field = { label: "Ticket", value: "Verify DNS", type: "ref" as const, ref: ref("project_ticket", "5") };
    expect(projectScheduleDisplay({ ...card("schedule_entry", name), fields: [field] })?.task).toBe("Verify DNS");
    expect(projectScheduleDisplay(projectBooking)).toMatchObject({
      fullName: name,
      task: "Check TCP/IP / DNS",
      trail: [{ label: "Acme" }, { label: "Observatory" }, { label: "Rollout" }],
    });
    expect(projectScheduleDisplay({ ...projectBooking, title: "Verify hardware / software" })).toMatchObject({
      task: "Verify hardware / software",
      trail: [],
    });
  });

  it("leaves other records and schedule types alone even when their labels contain separators", () => {
    expect(projectScheduleDisplay(card("project_ticket", name))).toBeNull();
    expect(projectScheduleDisplay(card("schedule_entry", name))).toBeNull();
    for (const label of ["S", "A"]) {
      expect(projectScheduleDisplay({ ...projectBooking, chips: [{ label, tone: "open" }] })).toBeNull();
    }
  });
});
