import { describe, expect, it } from "vitest";
import {
  offerExpiry,
  planOffers,
  OFFER_DURATION_MS,
} from "../../../src/waiting-list/offer-rules.ts";

const now = Date.parse("2026-12-15T08:00:00Z");
const start = now + 8 * 60 * 60 * 1000;
const request = (
  id: number,
  partySize: number,
  createdAt = new Date(now + id).toISOString(),
) => ({ id, partySize, createdAt });
const table = (freeSeats: number, tableId = 1) => ({
  tableId,
  code: `T${tableId}`,
  freeSeats,
});

describe("waiting-list offer rules", () => {
  it("selects Mary in the official example", () => {
    const offers = planOffers(
      [request(1, 2), request(2, 3), request(3, 4), request(4, 4)],
      [table(4)],
      now,
      start,
    );
    expect(offers.map((offer) => offer.entryId)).toEqual([3]);
  });
  it("skips requests too large and issues multiple offers without overselling", () => {
    const offers = planOffers(
      [request(1, 8), request(2, 4), request(3, 2), request(4, 1)],
      [table(6)],
      now,
      start,
    );
    expect(offers.map((offer) => offer.entryId)).toEqual([2, 3]);
    expect(
      offers
        .flatMap((offer) => offer.allocation)
        .reduce((sum, s) => sum + s.seats, 0),
    ).toBe(6);
  });
  it("breaks identical timestamp ties by entry ID", () => {
    const date = new Date(now).toISOString();
    expect(
      planOffers(
        [request(2, 2, date), request(1, 2, date)],
        [table(2)],
        now,
        start,
      )[0].entryId,
    ).toBe(1);
  });
  it("can split a party across configured tables", () => {
    const offers = planOffers(
      [request(1, 5)],
      [table(2), table(3, 2)],
      now,
      start,
    );
    expect(offers[0].allocation.map((seat) => seat.seats)).toEqual([2, 3]);
  });
  it("does not mutate inputs", () => {
    const tables = [table(4)];
    const requests = [request(2, 2), request(1, 3)];
    planOffers(requests, tables, now, start);
    expect(tables[0].freeSeats).toBe(4);
    expect(requests.map((entry) => entry.id)).toEqual([2, 1]);
  });
  it("expires after six hours or earlier at slot start", () => {
    expect(offerExpiry(now, start)).toBe(
      new Date(now + OFFER_DURATION_MS).toISOString(),
    );
    expect(offerExpiry(now, now + 1000)).toBe(
      new Date(now + 1000).toISOString(),
    );
  });
  it("does not issue offers at or after slot start", () => {
    expect(offerExpiry(now, now)).toBeNull();
    expect(planOffers([request(1, 2)], [table(2)], now, now - 1)).toEqual([]);
  });
  it("does not issue offers without sufficient free seats", () => {
    expect(planOffers([request(1, 2)], [table(1)], now, start)).toEqual([]);
    expect(planOffers([], [table(4)], now, start)).toEqual([]);
  });
});
