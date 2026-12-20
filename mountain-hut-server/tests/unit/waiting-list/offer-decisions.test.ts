// MH-275: what happens when a hiker accepts or declines an offer that is not (or no longer) theirs to take.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";
import {
  allergensTable,
  reservationAllergensTable,
  reservationsTable,
  tableAvailabilityTable,
  tablesTable,
  timeSlotTable,
  usersTable,
  waitingListTable,
} from "#src/db/schema";
import {
  createIsolatedTestDatabase,
  resetTestDatabase,
} from "../../test-database.ts";

const testDb = vi.hoisted(() => ({
  instance: null as ReturnType<typeof createIsolatedTestDatabase> | null,
}));
vi.mock("#src/db/database", () => ({
  get db() {
    return testDb.instance!.db;
  },
}));
import { processWaitingListSlot } from "#src/waiting-list/offer-engine";
import {
  acceptWaitingListOffer,
  declineWaitingListOffer,
} from "#src/waiting-list/waiting-list-service";

const now = new Date("2099-01-01T08:00:00Z");
const deadline = new Date("2099-01-01T14:00:00Z"); // 6 hours later
const slotStart = new Date("2099-01-02T11:00:00Z"); // 12:00 in Rome
const ana = 1;
const ben = 2;
const employee = 3;
const anaRequest = 10;
const benRequest = 20;
const slotId = 1;
const tableId = 1;
const peanuts = 1;

const db = () => testDb.instance!.db;
const queue = () =>
  db().select().from(waitingListTable).orderBy(waitingListTable.id);
const bookings = () => db().select().from(reservationsTable);

beforeAll(() => {
  testDb.instance = createIsolatedTestDatabase();
});
afterAll(() => {
  testDb.instance?.client.close();
  testDb.instance?.cleanup();
});

// One table with 4 free seats: Ana has the offer, Ben is next in the list
beforeEach(async () => {
  await resetTestDatabase(testDb.instance!.client);
  const account = { surname: "Test", passwordHash: "test" };
  await db()
    .insert(usersTable)
    .values([
      {
        ...account,
        id: ana,
        email: "ana@example.test",
        name: "Ana",
        type: "HIKER",
      },
      {
        ...account,
        id: ben,
        email: "ben@example.test",
        name: "Ben",
        type: "HIKER",
      },
      {
        ...account,
        id: employee,
        email: "eve@example.test",
        name: "Eve",
        type: "EMPLOYEE",
      },
    ]);
  await db()
    .insert(timeSlotTable)
    .values({ id: slotId, date: "2099-01-02", from: "12:00", to: "13:00" });
  await db().insert(tablesTable).values({ id: tableId, code: "T1", seats: 4 });
  await db().insert(tableAvailabilityTable).values({ slotId, tableId });
  await db().insert(allergensTable).values({ id: peanuts, name: "Peanuts" });
  await db()
    .insert(waitingListTable)
    .values([
      {
        id: anaRequest,
        userId: ana,
        slotId,
        partySize: 4,
        allergenIds: [peanuts],
        createdAt: "2099-01-01T07:00:00.000Z",
      },
      {
        id: benRequest,
        userId: ben,
        slotId,
        partySize: 4,
        createdAt: "2099-01-01T07:30:00.000Z",
      },
    ]);
  await processWaitingListSlot(slotId, now);
});

describe.each([
  ["accept", acceptWaitingListOffer],
  ["decline", declineWaitingListOffer],
])("%s a waiting list offer", (_action, decide) => {
  async function expectNothingChanged() {
    expect(await queue()).toMatchObject([
      { id: anaRequest, status: "OFFERED" },
      { id: benRequest, status: "WAITING" },
    ]);
    expect(await bookings()).toEqual([]);
  }

  it("is refused for an account that does not exist", async () => {
    await expect(decide(999, anaRequest, now)).rejects.toMatchObject({
      statusCode: 404,
      message: "User not found",
    });
    await expectNothingChanged();
  });

  it("is refused for the hut staff", async () => {
    await expect(decide(employee, anaRequest, now)).rejects.toMatchObject({
      statusCode: 403,
    });
    await expectNothingChanged();
  });

  it("is refused for the offer of another hiker", async () => {
    await expect(decide(ben, anaRequest, now)).rejects.toMatchObject({
      statusCode: 404,
    });
    await expectNothingChanged();
  });

  it("is refused while the request is still waiting", async () => {
    await expect(decide(ben, benRequest, now)).rejects.toMatchObject({
      statusCode: 409,
      message: "Waiting list request has no active offer",
    });
    await expectNothingChanged();
  });

  it("is refused at the deadline, and the seats go to the next hiker", async () => {
    await expect(decide(ana, anaRequest, deadline)).rejects.toMatchObject({
      statusCode: 409,
      message: "Waiting list offer has expired",
    });
    expect(await queue()).toMatchObject([
      { id: benRequest, status: "OFFERED" },
    ]);
    expect(await bookings()).toEqual([]);
  });

  it("is refused once the slot has started, and the whole list is cleared", async () => {
    await db()
      .update(waitingListTable)
      .set({ offerExpiresAt: "2099-01-03T00:00:00.000Z" })
      .where(eq(waitingListTable.id, anaRequest));
    await expect(decide(ana, anaRequest, slotStart)).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(await queue()).toEqual([]);
    expect(await bookings()).toEqual([]);
  });
});

describe("accept a waiting list offer that no longer fits", () => {
  it("does not create a second booking in the same slot", async () => {
    await db().insert(tablesTable).values({ id: 2, code: "T2", seats: 2 });
    await db()
      .insert(reservationsTable)
      .values({ userId: ana, slotId, tableId: 2, partySize: 2 });
    await expect(
      acceptWaitingListOffer(ana, anaRequest, now),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "You already have a booking for this time slot",
    });
    expect(await bookings()).toHaveLength(1);
  });

  it("does not book without an allergen of the request", async () => {
    await db().delete(allergensTable).where(eq(allergensTable.id, peanuts));
    await expect(
      acceptWaitingListOffer(ana, anaRequest, now),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "One or more requested allergens are no longer available",
    });
    expect(await bookings()).toEqual([]);
  });
});

describe("a valid waiting list offer", () => {
  it("becomes a booking with its allergens one moment before the deadline", async () => {
    const booking = await acceptWaitingListOffer(
      ana,
      anaRequest,
      new Date(deadline.getTime() - 1),
    );
    expect(booking).toMatchObject({
      status: "PLACED",
      partySize: 4,
      allergenIds: [peanuts],
    });
    expect(await bookings()).toMatchObject([
      { userId: ana, tableId, partySize: 4, status: "PLACED" },
    ]);
    expect(await db().select().from(reservationAllergensTable)).toMatchObject([
      { allergenId: peanuts },
    ]);
    expect(await queue()).toMatchObject([
      { id: benRequest, status: "WAITING" },
    ]);
  });

  it("goes to the next hiker when it is declined", async () => {
    expect(await declineWaitingListOffer(ana, anaRequest, now)).toEqual({
      id: anaRequest,
      status: "DECLINED",
    });
    expect(await queue()).toMatchObject([
      { id: benRequest, status: "OFFERED" },
    ]);
  });
});
