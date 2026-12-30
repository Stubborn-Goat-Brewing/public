import { describe, expect, it } from "vitest";
import { scheduledDates, serviceStatus, type ServiceVisit } from "./services";

describe("scheduledDates", () => {
  it("steps weekly frequencies by days", () => {
    expect(
      scheduledDates(
        { frequency: "every_2_weeks", starts_on: "2027-01-04", ends_on: null },
        "2027-01-10",
        "2027-02-15",
      ),
    ).toEqual(["2027-01-18", "2027-02-01", "2027-02-15"]);
  });

  it("keeps the start day for monthly steps and clamps short months", () => {
    expect(
      scheduledDates(
        { frequency: "monthly", starts_on: "2027-01-31", ends_on: null },
        "2027-01-01",
        "2027-04-30",
      ),
    ).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  it("finds quarterly dates far from the start and stops at the contract end", () => {
    expect(
      scheduledDates(
        {
          frequency: "quarterly",
          starts_on: "2025-03-15",
          ends_on: "2027-09-01",
        },
        "2027-01-01",
        "2027-12-31",
      ),
    ).toEqual(["2027-03-15", "2027-06-15"]);
  });

  it("returns nothing for as-needed services", () => {
    expect(
      scheduledDates(
        { frequency: "as_needed", starts_on: null, ends_on: null },
        "2027-01-01",
        "2027-12-31",
      ),
    ).toEqual([]);
  });
});

describe("serviceStatus", () => {
  const service = {
    frequency: "monthly" as const,
    starts_on: "2026-10-10",
    ends_on: null,
    is_active: true,
  };
  const visit = (due_on: string): ServiceVisit => ({
    id: due_on,
    service_id: "s",
    due_on,
    status: "done",
    done_on: due_on,
    notes: null,
    recorded_by: null,
    created_at: due_on,
  });

  it("lists unlogged past visits and the next upcoming one", () => {
    expect(serviceStatus(service, [visit("2026-11-10")], "2026-12-30")).toEqual(
      {
        open: ["2026-10-10", "2026-12-10"],
        next: "2027-01-10",
      },
    );
  });

  it("treats a visit due today as open", () => {
    expect(
      serviceStatus(
        service,
        [visit("2026-10-10"), visit("2026-11-10")],
        "2026-12-10",
      ).open,
    ).toEqual(["2026-12-10"]);
  });
});
