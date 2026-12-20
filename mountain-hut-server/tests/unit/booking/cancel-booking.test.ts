import { describe, it, expect, vi, beforeEach } from "vitest";
import { cancelBooking } from "#src/booking/services/cancel-booking";
import { db } from "#src/db/database";
import { reconcileWaitingListSlot } from "#src/waiting-list/offer-reconciliation";

vi.mock("#src/waiting-list/offer-reconciliation", () => ({
  reconcileWaitingListSlot: vi.fn().mockResolvedValue([]),
}));

// Mock db
vi.mock("#src/db/database", () => ({
  db: { transaction: vi.fn() },
}));

describe("cancelBooking (Unit Tests)", () => {
  // Happy Path data
  const validUser = { id: 1, type: "HIKER" };
  const validReservation = {
    id: 100,
    userId: 1,
    slotId: 50,
    status: "PLACED",
    partySize: 2,
    description: null,
    createdAt: new Date("2026-11-10T10:00:00Z"),
  };
  const validSlot = {
    id: 50,
    date: "2026-11-20",
    from: "12:00", // (in the future compared to fixedNow)
    to: "13:00",
  };
  const fixedNow = new Date("2026-11-18T10:00:00Z");

  let mockUpdateSet: ReturnType<typeof vi.fn>;
  let mockUpdateWhere: ReturnType<typeof vi.fn>;

  function setupTransactionMocks(
    userResult: any[],
    reservationResult: any[],
    slotResult: any[] = [validSlot],
  ) {
    const mockLimit = vi
      .fn()
      .mockResolvedValueOnce(userResult) // 1st query: usersTable
      .mockResolvedValueOnce(reservationResult) // 2nd query: selected reservation
      .mockResolvedValueOnce(slotResult); // 4th query: time slot

    mockUpdateWhere = vi.fn().mockResolvedValue(undefined);
    mockUpdateSet = vi.fn().mockReturnValue({ where: mockUpdateWhere });

    let selectCount = 0;
    const fakeTx = {
      select: () => {
        const query = selectCount++;
        return {
          from: () => {
            if (query === 0 || query === 1) {
              return { where: () => ({ limit: mockLimit }) };
            }
            if (query === 2) {
              return { where: vi.fn().mockResolvedValue(reservationResult) };
            }
            if (query === 3) {
              return { where: () => ({ limit: mockLimit }) };
            }
            return {
              innerJoin: () => ({
                where: vi.fn().mockResolvedValue([]),
              }),
            };
          },
        };
      },
      update: () => ({
        set: mockUpdateSet,
      }),
    };

    vi.mocked(db.transaction).mockImplementation(async (callback) => {
      return callback(fakeTx as any);
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("cancels a valid PLACED booking at any time", async () => {
    setupTransactionMocks([validUser], [validReservation]);

    const result = await cancelBooking({
      bookingId: 100,
      userId: 1,
    });

    expect(result).toEqual({ id: 100, status: "CANCELED" });
    expect(mockUpdateSet).toHaveBeenCalledWith({ status: "CANCELED" });
    expect(mockUpdateWhere).toHaveBeenCalledTimes(1);
    expect(reconcileWaitingListSlot).toHaveBeenCalledWith(
      expect.anything(),
      50,
    );
  });

  it("throws 404 if user does not exist", async () => {
    setupTransactionMocks([], []);

    await expect(
      cancelBooking({ bookingId: 100, userId: 999 }),
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "User not found",
    });
  });

  it("throws 403 if user is not a HIKER", async () => {
    setupTransactionMocks([{ id: 2, type: "EMPLOYEE" }], []);

    await expect(
      cancelBooking({ bookingId: 100, userId: 2 }),
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "Only hikers can cancel bookings",
    });
  });

  it("throws 404 if booking belongs to another user (prevents enumeration)", async () => {
    const otherUserReservation = { ...validReservation, userId: 99 };
    setupTransactionMocks([validUser], [otherUserReservation]);

    await expect(
      cancelBooking({ bookingId: 100, userId: 1 }),
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Booking not found",
    });
  });

  it("throws 409 if booking is already CANCELED or FULFILLED", async () => {
    const canceledReservation = { ...validReservation, status: "CANCELED" };
    setupTransactionMocks([validUser], [canceledReservation]);

    await expect(
      cancelBooking({ bookingId: 100, userId: 1 }),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Only placed bookings may be canceled",
    });
  });

  it("throws 404 if the booking's time slot no longer exists", async () => {
    setupTransactionMocks([validUser], [validReservation], []);

    await expect(
      cancelBooking({ bookingId: 100, userId: 1 }),
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Time slot not found",
    });
  });
});
