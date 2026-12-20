import { describe, expect, it } from "vitest";
import { calculateFreeTables } from "#src/booking/rules/free-tables";

describe("calculateFreeTables", () => {
  const tables = [
    { tableId: 1, code: "T1", seats: 6 },
    { tableId: 2, code: "T2", seats: 4 },
  ];
  it("returns full capacity with no reservations", () => {
    expect(calculateFreeTables(tables, []).map((t) => t.freeSeats)).toEqual([
      6, 4,
    ]);
  });
  it("aggregates reservations by table without mutating inputs", () => {
    const reservations = [
      { tableId: 1, partySize: 2 },
      { tableId: 1, partySize: 3 },
      { tableId: 2, partySize: 1 },
    ];
    const before = JSON.stringify({ tables, reservations });
    expect(calculateFreeTables(tables, reservations)).toEqual([
      { tableId: 1, code: "T1", freeSeats: 1 },
      { tableId: 2, code: "T2", freeSeats: 3 },
    ]);
    expect(JSON.stringify({ tables, reservations })).toBe(before);
  });
  it("clamps fully booked or overbooked tables to zero", () => {
    expect(
      calculateFreeTables(tables, [
        { tableId: 1, partySize: 6 },
        { tableId: 2, partySize: 9 },
      ]).map((t) => t.freeSeats),
    ).toEqual([0, 0]);
  });
  it("ignores unconfigured tables and handles empty slots", () => {
    const reservations = [{ tableId: 99, partySize: 10 }];
    expect(calculateFreeTables(tables, reservations)).toEqual(
      calculateFreeTables(tables, []),
    );
    expect(calculateFreeTables([], reservations)).toEqual([]);
  });
});
