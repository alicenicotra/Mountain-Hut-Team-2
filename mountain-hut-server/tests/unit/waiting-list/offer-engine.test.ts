// DB-backed service tests, following the isolated DB pattern in tests/unit/list-slots.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { allergensTable, reservationsTable, tableAvailabilityTable, tablesTable, timeSlotTable, usersTable, waitingListTable } from "#src/db/schema";
import { createIsolatedTestDatabase, resetTestDatabase } from "../../test-database.ts";

const testDb = vi.hoisted(() => ({ instance: null as ReturnType<typeof createIsolatedTestDatabase> | null }));
vi.mock("#src/db/database", () => ({ get db() { return testDb.instance!.db; } }));
import { processWaitingListSlot, processWaitingLists } from "#src/waiting-list/offer-engine";
import { joinWaitingList, listMyWaitingList, withdrawWaitingList } from "#src/waiting-list/waiting-list-service";
import { createBooking } from "#src/booking/services/booking";
import { cancelBooking } from "#src/booking/services/cancel-booking";
import { changeBooking } from "#src/booking/services/change-booking";
import { registerOfferHandler, type CommittedOffer } from "#src/waiting-list/offer-events";
import { createWaitingListScheduler } from "#src/waiting-list/offer-scheduler";
import { getAvailability } from "#src/booking/services/availability";

const now = new Date("2099-01-01T08:00:00Z");
const date = "2099-01-02";
const setup = () => testDb.instance!.db;
beforeAll(() => { testDb.instance = createIsolatedTestDatabase(); });
beforeEach(async () => { await resetTestDatabase(testDb.instance!.client); });
afterAll(() => { testDb.instance?.client.close(); testDb.instance?.cleanup(); });

async function fixture() {
  const db = setup();
  const users = await db.insert(usersTable).values([1, 2, 3, 4, 5].map((id) => ({
    email: `test${id}@example.com`, name: `Hiker ${id}`, surname: "Test", passwordHash: "test", type: "HIKER" as const,
  }))).returning();
  const [slot] = await db.insert(timeSlotTable).values({ date, from: "12:00", to: "13:00" }).returning();
  const [table] = await db.insert(tablesTable).values({ code: "T1", seats: 4 }).returning();
  await db.insert(tableAvailabilityTable).values({ tableId: table.id, slotId: slot.id });
  const queue = async (index: number, partySize: number) => {
    const [entry] = await db.insert(waitingListTable).values({ userId: users[index].id, slotId: slot.id,
      partySize, createdAt: new Date(now.getTime() + index).toISOString() }).returning();
    return entry;
  };
  const entries = () => db.select().from(waitingListTable).where(eq(waitingListTable.slotId, slot.id));
  return { db, users, slot, table, queue, entries };
}

import { loadActiveOfferHolds } from "#src/waiting-list/waiting-list-capacity";

describe("waiting-list offer engine and capacity", () => {
  it("returns no active holds when no slots are requested", async () => {
    expect(await loadActiveOfferHolds(setup(), [], now)).toEqual([]);
  });

  it("provides appropriate messages for hikers and staff with pending offers", async () => {
    const f = await fixture();
    await f.queue(0, 4);
    await processWaitingListSlot(f.slot.id);

    const input = {
      userId: f.users[0].id,
      slotId: f.slot.id,
      partySize: 1,
    };

    await expect(createBooking(input)).rejects.toThrow(
      "You already have a waiting list offer for this time slot. Accept it in My bookings"
    );

    await expect(createBooking({
      ...input, allowStaffLateBooking: true,
    })).rejects.toThrow(
      "This hiker already has a pending waiting list offer for this time slot"
    );
  });

  it("lists only the authenticated hiker's active requests", async () => {
    const f = await fixture();
    const first = await f.queue(0, 4);
    const second = await f.queue(1, 2);

    await processWaitingListSlot(f.slot.id, now);

    expect(await listMyWaitingList(f.users[0].id, now)).toMatchObject([
      { id: first.id, status: "OFFERED", date, from: "12:00", to: "13:00" },
    ]);
    expect(await listMyWaitingList(f.users[1].id, now)).toMatchObject([
      { id: second.id, status: "WAITING", offerExpiresAt: null },
    ]);
    expect(await listMyWaitingList(f.users[2].id, now)).toEqual([]);

    const expiry = new Date("2099-01-01T14:00:00Z");
    expect(await listMyWaitingList(f.users[0].id, expiry)).toEqual([]);

    const start = new Date("2099-01-02T11:00:00Z");
    expect(await listMyWaitingList(f.users[1].id, start)).toEqual([]);
  });

  it("allows joining exactly two hours before the slot but not later", async () => {
    const f = await fixture();
    await createBooking({
      userId: f.users[0].id, slotId: f.slot.id, partySize: 4,
    });

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2099-01-02T09:00:00Z"));
      await expect(joinWaitingList({
        userId: f.users[1].id, slotId: f.slot.id, partySize: 2,
      })).resolves.toMatchObject({ status: "WAITING" });

      vi.setSystemTime(new Date("2099-01-02T09:00:00.001Z"));
      await expect(joinWaitingList({
        userId: f.users[2].id, slotId: f.slot.id, partySize: 2,
      })).rejects.toMatchObject({ statusCode: 409 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows joining when free seats cannot fit the entire party", async () => {
    const f = await fixture();
    await createBooking({
      userId: f.users[0].id, slotId: f.slot.id, partySize: 2,
    });
    await expect(joinWaitingList({
      userId: f.users[1].id, slotId: f.slot.id, partySize: 3,
    })).resolves.toMatchObject({ status: "WAITING" });
  });

  it("rejects invalid party size, missing users, non-hikers and missing slots", async () => {
    const f = await fixture();
    const input = { userId: f.users[0].id, slotId: f.slot.id, partySize: 1 };
    await expect(joinWaitingList({ ...input, partySize: 0 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(joinWaitingList({ ...input, userId: 9999 })).rejects.toMatchObject({ statusCode: 404 });
    await expect(joinWaitingList({ ...input, slotId: 9999 })).rejects.toMatchObject({ statusCode: 404 });
    await f.db.update(usersTable).set({ type: "EMPLOYEE" }).where(eq(usersTable.id, f.users[0].id));
    await expect(joinWaitingList(input)).rejects.toMatchObject({ statusCode: 403 });
    await expect(withdrawWaitingList(f.users[0].id, 1)).rejects.toMatchObject({ statusCode: 403 });
    await expect(withdrawWaitingList(9999, 1)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("rejects requests exceeding capacity, existing bookings and started slots", async () => {
    const f = await fixture();
    const input = { userId: f.users[0].id, slotId: f.slot.id, partySize: 4 };
    await expect(joinWaitingList({ ...input, partySize: 5 })).rejects.toMatchObject({ statusCode: 409 });
    await createBooking(input);
    await expect(joinWaitingList(input)).rejects.toMatchObject({ statusCode: 409 });
    await f.db.update(timeSlotTable).set({ date: "2000-01-01" }).where(eq(timeSlotTable.id, f.slot.id));
    await expect(joinWaitingList({ ...input, userId: f.users[1].id })).rejects.toMatchObject({ statusCode: 409 });
  });

  it("preserves allergen and description validation and rejects unknown allergens", async () => {
    const f = await fixture();
    await createBooking({ userId: f.users[0].id, slotId: f.slot.id, partySize: 4 });
    const input = { userId: f.users[1].id, slotId: f.slot.id, partySize: 2 };
    await expect(joinWaitingList({ ...input, allergenIds: [9999] })).rejects.toMatchObject({ statusCode: 400 });
    const [allergen] = await f.db.insert(allergensTable).values({ name: "Milk" }).returning();
    const entry = await joinWaitingList({ ...input, description: "  No milk  ", allergenIds: [allergen.id, allergen.id] });
    expect(entry).toMatchObject({
      description: "No milk",
      allergens: [{ id: allergen.id, name: "Milk" }],
      date, from: "12:00", to: "13:00",
    });
    expect(entry).not.toHaveProperty("userId");
    expect(entry).not.toHaveProperty("allocation");
    expect(entry).not.toHaveProperty("allergenIds");
    expect(await listMyWaitingList(f.users[1].id)).toEqual([entry]);
  });

  it("also protects holds from staff bookings and prevents duplicate direct bookings", async () => {
    const f = await fixture();
    await f.queue(0, 3);
    await processWaitingListSlot(f.slot.id);
    await expect(createBooking({ userId: f.users[1].id, slotId: f.slot.id, partySize: 2, allowStaffLateBooking: true })).rejects.toMatchObject({ statusCode: 409 });
    await expect(createBooking({ userId: f.users[0].id, slotId: f.slot.id, partySize: 1 })).rejects.toMatchObject({ statusCode: 409 });
    await expect(createBooking({ userId: f.users[2].id, slotId: f.slot.id, partySize: 1, allowStaffLateBooking: true })).resolves.toMatchObject({ partySize: 1 });
  });

  it("processes every queued slot and leaves other slots independent", async () => {
    const f = await fixture();
    const first = await f.queue(0, 4);
    const [secondSlot] = await f.db.insert(timeSlotTable).values({ date, from: "19:00", to: "20:00" }).returning();
    await f.db.insert(tableAvailabilityTable).values({ tableId: f.table.id, slotId: secondSlot.id });
    const [second] = await f.db.insert(waitingListTable).values({ userId: f.users[0].id, slotId: secondSlot.id, partySize: 4, createdAt: now.toISOString() }).returning();
    const offers = await processWaitingLists(now);
    expect(offers.map((offer) => offer.entryId).sort((a, b) => a - b)).toEqual([first.id, second.id]);
    expect(await processWaitingLists(now)).toEqual([]);
  });

  it("persists the largest fitting request, breaking ties by age, and is idempotent", async () => {
    const f = await fixture();
    await f.queue(0, 2);
    await f.queue(1, 3);
    const mary = await f.queue(2, 4);
    await f.queue(3, 4);
    expect((await processWaitingListSlot(f.slot.id, now)).map((offer) => offer.entryId)).toEqual([mary.id]);
    expect(await processWaitingListSlot(f.slot.id, now)).toEqual([]);
    const offered = (await f.entries()).find((e) => e.id === mary.id)!;
    expect(offered).toMatchObject({ status: "OFFERED", allocation: [{ tableId: f.table.id, seats: 4 }], offerExpiresAt: "2099-01-01T14:00:00.000Z" });
  });
  it("expires an offer at its exact deadline and reoffers the seats", async () => {
    const f = await fixture();
    const first = await f.queue(0, 4);
    const next = await f.queue(1, 4);
    await processWaitingListSlot(f.slot.id, now);
    const deadline = new Date(now.getTime() + 6 * 60 * 60 * 1000);
    expect((await processWaitingListSlot(f.slot.id, deadline)).map((o) => o.entryId)).toEqual([next.id]);
    expect((await f.entries()).some((e) => e.id === first.id)).toBe(false);
  });
  it("clears both waiting and offered requests when the slot starts", async () => {
    const f = await fixture();
    await f.queue(0, 4);
    await f.queue(1, 2);
    await processWaitingListSlot(f.slot.id, now);
    expect(await processWaitingListSlot(f.slot.id, new Date("2099-01-02T11:00:00Z"))).toEqual([]);
    expect(await f.entries()).toEqual([]);
  });
  it("blocks regular bookings and availability while a hold is active", async () => {
    const f = await fixture();
    await f.queue(0, 4);
    await processWaitingListSlot(f.slot.id);
    expect((await getAvailability(date, 1)).slots[0]).toMatchObject({ available: false, availableSeats: 0 });
    await expect(createBooking({ userId: f.users[1].id, slotId: f.slot.id, partySize: 1 })).rejects.toMatchObject({ statusCode: 409 });
  });
  it("offers released seats on cancellation, then reoffers on withdrawal", async () => {
    const f = await fixture();
    const booking = await createBooking({ userId: f.users[0].id, slotId: f.slot.id, partySize: 4 });
    const first = await joinWaitingList({ userId: f.users[1].id, slotId: f.slot.id, partySize: 4 });
    const second = await joinWaitingList({ userId: f.users[2].id, slotId: f.slot.id, partySize: 2 });
    await cancelBooking({ userId: f.users[0].id, bookingId: booking.reservations[0].reservationId });
    expect((await f.entries()).find((e) => e.id === first.id)?.status).toBe("OFFERED");
    await expect(withdrawWaitingList(f.users[3].id, first.id)).rejects.toMatchObject({ statusCode: 404 });
    await withdrawWaitingList(f.users[1].id, first.id);
    expect((await f.entries()).find((e) => e.id === second.id)?.status).toBe("OFFERED");
  });
  it("persists multiple simultaneous offers without exceeding capacity", async () => {
    const f = await fixture();
    const first = await f.queue(0, 3);
    const second = await f.queue(1, 1);
    await f.queue(2, 1);
    expect((await processWaitingListSlot(f.slot.id, now)).map((offer) => offer.entryId)).toEqual([first.id, second.id]);
    const holds = (await f.entries()).filter((e) => e.status === "OFFERED").flatMap((e) => e.allocation);
    expect(holds.reduce((total, hold) => total + hold.seats, 0)).toBe(4);
  });
  it("offers released seats after a party shrinks and prevents reclaiming the hold", async () => {
    const f = await fixture();
    const booking = await createBooking({ userId: f.users[0].id, slotId: f.slot.id, partySize: 4 });
    const entry = await joinWaitingList({ userId: f.users[1].id, slotId: f.slot.id, partySize: 2 });
    const bookingId = booking.reservations[0].reservationId;
    await changeBooking({ userId: f.users[0].id, bookingId, partySize: 2 });
    expect((await f.entries()).find((e) => e.id === entry.id)?.status).toBe("OFFERED");
    await expect(changeBooking({ userId: f.users[0].id, bookingId, partySize: 3 })).rejects.toMatchObject({ statusCode: 409 });
  });
  it("rejects joining when capacity is available and duplicate waiting requests", async () => {
    const f = await fixture();
    const request = { userId: f.users[1].id, slotId: f.slot.id, partySize: 4 };
    await expect(joinWaitingList(request)).rejects.toMatchObject({ statusCode: 409 });
    await f.db.insert(reservationsTable).values({ userId: f.users[0].id, slotId: f.slot.id, tableId: f.table.id, partySize: 4 });
    await expect(joinWaitingList(request)).resolves.toMatchObject({ status: "WAITING" });
    await expect(joinWaitingList(request)).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("MH-266 committed offers", () => {
  it("removes orphaned requests without publishing if a legacy database lacks the slot", async ({ onTestFinished }) => {
    const f = await fixture();
    const client = testDb.instance!.client;
    await client.execute("PRAGMA foreign_keys = OFF");
    try {
      await f.db.insert(waitingListTable).values({
        userId: f.users[0].id, slotId: 9999, partySize: 1, createdAt: now.toISOString(),
      });
    } finally {
      await client.execute("PRAGMA foreign_keys = ON");
    }
    const consume = vi.fn().mockResolvedValue(undefined);
    onTestFinished(registerOfferHandler(consume));
    await expect(processWaitingListSlot(9999, now)).resolves.toEqual([]);
    expect(await f.db.select().from(waitingListTable)).toEqual([]);
    expect(consume).not.toHaveBeenCalled();
  });

  it("publishes only committed holds and never replays them on a later tick", async ({ onTestFinished }) => {
    const f = await fixture();
    const entry = await f.queue(0, 4);
    const observed: Array<[CommittedOffer, string | undefined]> = [];
    onTestFinished(registerOfferHandler(async (offer) => {
      observed.push([offer, (await f.entries())[0]?.status]);
    }));
    const scheduler = createWaitingListScheduler({ log: { error: vi.fn() } });
    await scheduler.runOnce();
    await scheduler.runOnce();
    expect(observed).toEqual([[{
      entryId: entry.id, slotId: f.slot.id, expiresAt: (await f.entries())[0].offerExpiresAt,
    }, "OFFERED"]]);
  });

  it("discards tentative offers on a failed booking, then publishes on a successful retry", async ({ onTestFinished }) => {
    const f = await fixture();
    const entry = await f.queue(0, 3);
    const consume = vi.fn().mockResolvedValue(undefined);
    onTestFinished(registerOfferHandler(consume));
    const input = { userId: f.users[1].id, slotId: f.slot.id };
    await expect(createBooking({ ...input, partySize: 2 })).rejects.toMatchObject({ statusCode: 409 });
    expect(consume).not.toHaveBeenCalled();
    expect(await f.entries()).toMatchObject([{ status: "WAITING" }]);
    await createBooking({ ...input, partySize: 1 });
    expect(consume).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ entryId: entry.id }));
  });

  it("isolates consumer failures and preserves later offers and committed holds", async ({ onTestFinished }) => {
    const f = await fixture();
    await f.queue(0, 2);
    const next = await f.queue(1, 2);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => { log.mockRestore(); });
    const consume = vi.fn().mockRejectedValueOnce(new Error("delivery unavailable")).mockResolvedValue(undefined);
    onTestFinished(registerOfferHandler(consume));
    await expect(processWaitingListSlot(f.slot.id, now)).resolves.toHaveLength(2);
    expect(log).toHaveBeenCalledTimes(1);
    expect(consume).toHaveBeenLastCalledWith(expect.objectContaining({ entryId: next.id }));
    expect((await f.entries()).map(e => e.status)).toEqual(["OFFERED", "OFFERED"]);
  });

  it("prevents duplicate registration and protects a replacement consumer from stale cleanup", async ({ onTestFinished }) => {
    const f = await fixture();
    await f.queue(0, 4);
    const consume = vi.fn().mockResolvedValue(undefined);
    const remove = registerOfferHandler(consume);
    onTestFinished(remove);
    expect(() => registerOfferHandler(vi.fn())).toThrow(/already registered/);
    remove();
    onTestFinished(registerOfferHandler(consume));
    remove();
    await processWaitingLists(now);
    expect(consume).toHaveBeenCalledTimes(1);
  });

  it("publishes offers for both slots when a booking moves", async ({ onTestFinished }) => {
    const f = await fixture();
    const booking = await createBooking({ userId: f.users[0].id, slotId: f.slot.id, partySize: 4 });
    const original = await f.queue(1, 4);
    const [target] = await f.db.insert(timeSlotTable).values({ date, from: "19:00", to: "20:00" }).returning();
    await f.db.insert(tableAvailabilityTable).values({ slotId: target.id, tableId: f.table.id });
    const [other] = await f.db.insert(waitingListTable).values({
      userId: f.users[2].id, slotId: target.id, partySize: 2, createdAt: new Date().toISOString(),
    }).returning();
    const consume = vi.fn().mockResolvedValue(undefined);
    onTestFinished(registerOfferHandler(consume));
    await changeBooking({ userId: f.users[0].id, bookingId: booking.reservations[0].reservationId,
      slotId: target.id, partySize: 2 });
    expect(consume).toHaveBeenCalledTimes(2);
    expect(consume).toHaveBeenCalledWith(expect.objectContaining({ slotId: target.id, entryId: other.id }));
    expect(consume).toHaveBeenCalledWith(expect.objectContaining({ slotId: f.slot.id, entryId: original.id }));
  });

  it("publishes on join and expiry, but never during slot cleanup", async ({ onTestFinished }) => {
    const f = await fixture();
    const first = await f.queue(0, 4);
    const consume = vi.fn().mockResolvedValue(undefined);
    onTestFinished(registerOfferHandler(consume));
    const next = await joinWaitingList({ userId: f.users[1].id, slotId: f.slot.id, partySize: 2 });
    expect(consume).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ entryId: first.id }));
    await processWaitingLists(new Date(consume.mock.calls[0][0].expiresAt));
    expect(consume).toHaveBeenLastCalledWith(expect.objectContaining({ entryId: next.id }));
    await processWaitingLists(new Date("2099-01-02T11:00:00Z"));
    expect(consume).toHaveBeenCalledTimes(2);
    expect(await f.entries()).toEqual([]);
  });
});
