import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "#src/db/database";
import { cancelBookingByWardenWithDetails } from "#src/booking/services/cancel-booking";
import { reconcileWaitingListSlot } from "#src/waiting-list/offer-reconciliation";
import { createReservationChangeNotification } from "#src/notifications/reservation-change-notification";

vi.mock("#src/waiting-list/offer-reconciliation", () => ({
  reconcileWaitingListSlot: vi.fn().mockResolvedValue([]),
}));

vi.mock("#src/notifications/reservation-change-notification", () => ({
  createReservationChangeNotification: vi.fn().mockResolvedValue({
    notification: {},
    email: null,
  }),
}));

vi.mock("#src/db/database", () => ({
  db: { transaction: vi.fn() },
}));

const warden = { id: 2, type: "WARDEN" };
const hiker = {
  id: 1,
  name: "Alice",
  surname: "Hiker",
  phoneNumber: null,
  email: "alice@example.test",
};
const placedReservation = {
  id: 20,
  userId: 1,
  slotId: 5,
  tableId: 3,
  partySize: 2,
  status: "PLACED",
  description: "Window seat",
  createdAt: "2026-12-01 10:00:00",
};
const futureSlot = {
  date: "2099-12-01",
  from: "12:00",
  to: "13:00",
};

interface TransactionSetup {
  actor?: object | null;
  selected?: object | null;
  slot?: object | null;
  rows?: object[];
  owner?: object | null;
  allergens?: Array<{ id: number; name: string }>;
}

function setupTransaction({
  actor = warden,
  selected = placedReservation,
  slot = futureSlot,
  rows = [placedReservation],
  owner = hiker,
  allergens = [{ id: 1, name: "Peanuts" }],
}: TransactionSetup = {}) {
  const results = [
    actor ? [actor] : [],
    selected ? [selected] : [],
    slot ? [slot] : [],
    rows,
    owner ? [owner] : [],
    allergens,
  ];
  let selectIndex = 0;
  const updateWhere = vi.fn().mockResolvedValue(undefined);
  const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
  const tx = {
    select: vi.fn(() => {
      const currentIndex = selectIndex++;
      return {
        from: vi.fn(() => ({
          where: vi.fn(() => {
            if (currentIndex === 3)
              return Promise.resolve(results[currentIndex]);
            return {
              limit: vi.fn().mockResolvedValue(results[currentIndex]),
            };
          }),
          innerJoin: vi.fn(() => ({
            where: vi.fn(() => ({
              orderBy: vi.fn().mockResolvedValue(results[currentIndex]),
            })),
          })),
        })),
      };
    }),
    update: vi.fn(() => ({ set: updateSet })),
  };

  vi.mocked(db.transaction).mockImplementation(async (callback) =>
    callback(tx as never),
  );
  return { updateSet, updateWhere };
}

describe("cancelBookingByWardenWithDetails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("cancels every table row and returns the staff list item without tables", async () => {
    const secondRow = {
      ...placedReservation,
      id: 21,
      tableId: 4,
      partySize: 3,
    };
    const { updateSet, updateWhere } = setupTransaction({
      rows: [placedReservation, secondRow],
      allergens: [
        { id: 1, name: "Peanuts" },
        { id: 1, name: "Peanuts" },
      ],
    });

    await expect(
      cancelBookingByWardenWithDetails({ bookingId: 20, wardenId: 2 }),
    ).resolves.toEqual({
      booking: {
        bookingId: 20,
        status: "CANCELED",
        partySize: 5,
        description: "Window seat",
        allergens: [{ id: 1, name: "Peanuts" }],
        date: futureSlot.date,
        slot: { id: 5, from: "12:00", to: "13:00" },
        hiker: {
          id: 1,
          name: "Alice",
          surname: "Hiker",
          phoneNumber: null,
          email: "alice@example.test",
        },
        tables: [],
      },
      notificationEmail: null,
    });
    expect(updateSet).toHaveBeenCalledWith({ status: "CANCELED" });
    expect(updateWhere).toHaveBeenCalledOnce();
    expect(reconcileWaitingListSlot).toHaveBeenCalledWith(expect.anything(), 5);
    expect(createReservationChangeNotification).toHaveBeenCalledWith(
      expect.anything(),
      { reservationId: 20, type: "CANCELLED", reason: undefined },
    );
  });

  it("normalizes omitted optional hiker and description fields to null", async () => {
    setupTransaction({
      selected: { ...placedReservation, description: undefined },
      owner: { id: 1, name: "Alice" },
      allergens: [],
    });

    const { booking } = await cancelBookingByWardenWithDetails({
      bookingId: 20,
      wardenId: 2,
    });

    expect(booking).toMatchObject({
      description: null,
      allergens: [],
      hiker: {
        id: 1,
        name: "Alice",
        surname: null,
        phoneNumber: null,
        email: null,
      },
    });
  });

  it("rejects missing users and non-warden actors", async () => {
    setupTransaction({ actor: null });
    await expect(
      cancelBookingByWardenWithDetails({ bookingId: 20, wardenId: 99 }),
    ).rejects.toMatchObject({ statusCode: 404, message: "User not found" });

    setupTransaction({ actor: { id: 2, type: "EMPLOYEE" } });
    await expect(
      cancelBookingByWardenWithDetails({ bookingId: 20, wardenId: 2 }),
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "Only wardens can cancel bookings",
    });
  });

  it("rejects missing or non-PLACED bookings", async () => {
    setupTransaction({ selected: null });
    await expect(
      cancelBookingByWardenWithDetails({ bookingId: 99, wardenId: 2 }),
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Booking not found",
    });

    setupTransaction({
      selected: { ...placedReservation, status: "CANCELED" },
    });
    await expect(
      cancelBookingByWardenWithDetails({ bookingId: 20, wardenId: 2 }),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Only placed bookings may be canceled",
    });
  });

  it("rejects a missing slot and a slot that has already started", async () => {
    setupTransaction({ slot: null });
    await expect(
      cancelBookingByWardenWithDetails({ bookingId: 20, wardenId: 2 }),
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Time slot not found",
    });

    setupTransaction({
      slot: { date: "2020-01-01", from: "12:00", to: "13:00" },
    });
    await expect(
      cancelBookingByWardenWithDetails({ bookingId: 20, wardenId: 2 }),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Time slot has already started",
    });
  });

  it("rejects a missing hiker", async () => {
    setupTransaction({ owner: null });
    await expect(
      cancelBookingByWardenWithDetails({ bookingId: 20, wardenId: 2 }),
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Hiker not found",
    });
  });
});
