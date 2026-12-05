import { describe, expect, it } from "vitest";
import { rangeDates } from "../../src/market";

describe("rangeDates", () => {
  it.each([
    ["1M", "2026-12-05", "2026-11-05"],
    ["3M", "2026-12-05", "2026-09-05"],
    ["6M", "2026-12-05", "2026-06-05"],
    ["1Y", "2026-12-05", "2025-12-05"],
    ["5Y", "2026-12-05", "2021-12-05"],
    // Month-end clamps to the shorter month instead of rolling over.
    ["1M", "2026-03-31", "2026-02-28"],
    ["1M", "2024-03-31", "2024-02-29"],
    ["3M", "2026-05-31", "2026-02-28"],
    // Crosses a year boundary.
    ["1M", "2026-01-15", "2025-12-15"],
  ] as const)("%s back from %s starts on %s", (range, today, start) => {
    expect(rangeDates(range, new Date(`${today}T23:30:00Z`))).toEqual({ start, end: today });
  });
});
