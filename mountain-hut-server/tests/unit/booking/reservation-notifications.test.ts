import type { Client } from "@libsql/client";
import Fastify, { type FastifyRequest } from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as schema from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";

vi.mock("#src/db/database", async () => {
  const { createIsolatedTestDatabase } = await import("../../test-database.ts");
  const { db, client, cleanup } = createIsolatedTestDatabase();
  return { db, __resNotifTestClient: client, __resNotifTestCleanup: cleanup };
});

const {
  db: testDb,
  __resNotifTestClient: client,
  __resNotifTestCleanup: cleanup,
} = (await import("#src/db/database")) as unknown as {
  db: (typeof import("#src/db/database"))["db"];
  __resNotifTestClient: Client;
  __resNotifTestCleanup: () => void;
};

import { reservationNotificationRoutes } from "#src/booking/routes/reservation-notification-routes";
import { notifyReservationChange } from "#src/notifications/reservation-change-notification";

let app: ReturnType<typeof Fastify>;

function makeUser(
  id: number,
  email: string,
  type: "HIKER" | "EMPLOYEE" | "WARDEN",
): NonNullable<FastifyRequest["user"]> {
  return {
    id,
    email,
    name: "Test",
    surname: "User",
    phoneNumber: null,
    type,
  };
}

function buildApp(user: FastifyRequest["user"]) {
  const instance = Fastify();
  instance.setValidatorCompiler(validatorCompiler);
  instance.setSerializerCompiler(serializerCompiler);
  instance.decorateRequest("user", null);
  instance.addHook("onRequest", async (request) => {
    request.user = user;
  });
  instance.register(reservationNotificationRoutes, { prefix: "/api/v1" });
  return instance;
}

beforeEach(async () => {
  await resetTestDatabase(client);

  await testDb.insert(schema.usersTable).values([
    {
      id: 1,
      email: "mario@example.com",
      passwordHash: "hash",
      name: "Mario",
      surname: "Rossi",
      phoneNumber: "+393331234567",
      type: "HIKER",
    },
    {
      id: 2,
      email: "giulia@example.com",
      passwordHash: "hash",
      name: "Giulia",
      surname: "Verdi",
      phoneNumber: "+393339876543",
      type: "HIKER",
    },
    {
      id: 3,
      email: null,
      passwordHash: null,
      name: "WalkIn",
      surname: "Guest",
      phoneNumber: "+393330009999",
      type: "THROWAWAY",
    },
  ]);

  await testDb.insert(schema.timeSlotTable).values({
    id: 10,
    date: "2026-12-20",
    from: "12:00",
    to: "14:00",
  });

  await testDb.insert(schema.tablesTable).values({
    id: 20,
    code: "T4",
    seats: 6,
  });

  await testDb.insert(schema.reservationsTable).values([
    {
      id: 100,
      userId: 1,
      slotId: 10,
      tableId: 20,
      partySize: 4,
      status: "PLACED",
    },
    {
      id: 101,
      userId: 2,
      slotId: 10,
      tableId: 20,
      partySize: 2,
      status: "CANCELED",
    },
    {
      id: 102,
      userId: 3,
      slotId: 10,
      tableId: 20,
      partySize: 2,
      status: "PLACED",
    },
  ]);
});

afterEach(async () => {
  if (app) await app.close();
});

afterAll(() => {
  cleanup();
});

describe("notifyReservationChange (MH-241)", () => {
  it("stores an in-app notification and sends an email for MODIFIED reservations", async () => {
    const sendEmail = vi.fn().mockResolvedValue(undefined);
    const result = await notifyReservationChange(
      {
        reservationId: 100,
        type: "MODIFIED",
        changes: [
          { field: "partySize", before: "3", after: "4" },
          { field: "table", before: "T2", after: "T4" },
        ],
        now: new Date("2026-12-12T10:00:00.000Z"),
      },
      { sendEmail },
    );

    expect(result).not.toBeNull();
    expect(result?.emailSent).toBe(true);
    expect(result?.notification).toMatchObject({
      reservationId: 100,
      userId: 1,
      type: "MODIFIED",
      read: false,
      reason: null,
      createdAt: "2026-12-12T10:00:00.000Z",
      changes: [
        { field: "partySize", before: "3", after: "4" },
        { field: "table", before: "T2", after: "T4" },
      ],
    });

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("mario@example.com");
    expect(mail.subject).toContain("#100");
    expect(mail.subject).toContain("modified");
    expect(mail.text).toContain("partySize: 3 -> 4");
    expect(mail.html).toContain("T4");
  });

  it("stores reason and sends email for CANCELLED reservations", async () => {
    const sendEmail = vi.fn().mockResolvedValue(undefined);
    const result = await notifyReservationChange(
      {
        reservationId: 101,
        type: "CANCELLED",
        reason: "Hut closed for maintenance",
        now: new Date("2026-12-12T11:00:00.000Z"),
      },
      { sendEmail },
    );

    expect(result?.emailSent).toBe(true);
    expect(result?.notification.reason).toBe("Hut closed for maintenance");
    expect(sendEmail.mock.calls[0][0].text).toContain(
      "Reason: Hut closed for maintenance",
    );
  });

  it("keeps the in-app notification and logs when email delivery fails", async () => {
    const sendEmail = vi.fn().mockRejectedValue(new Error("SMTP down"));
    const log = { error: vi.fn() };

    const result = await notifyReservationChange(
      { reservationId: 100, type: "MODIFIED" },
      { sendEmail, log },
    );

    expect(result?.emailSent).toBe(false);
    expect(result?.notification.id).toBeTypeOf("number");
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it("returns null for a missing reservation and skips email when hiker has no email", async () => {
    const sendEmail = vi.fn();

    const missing = await notifyReservationChange(
      { reservationId: 9999, type: "CANCELLED" },
      { sendEmail },
    );
    expect(missing).toBeNull();

    const noEmail = await notifyReservationChange(
      { reservationId: 102, type: "MODIFIED" },
      { sendEmail },
    );
    expect(noEmail?.emailSent).toBe(false);
    expect(noEmail?.notification.userId).toBe(3);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("Reservation notifications API (MH-243)", () => {
  it("enforces hiker-only access (401 unauth, 403 for staff)", async () => {
    app = buildApp(null);
    const unauth = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications",
    });
    expect(unauth.statusCode).toBe(401);
    await app.close();

    for (const role of ["EMPLOYEE", "WARDEN"] as const) {
      app = buildApp(makeUser(9, "staff@example.com", role));
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/reservation-notifications",
      });
      expect(res.statusCode).toBe(403);
      await app.close();
    }
  });

  it("lists only the authenticated hiker's notifications newest first and supports unreadOnly", async () => {
    await testDb.insert(schema.reservationNotificationsTable).values([
      {
        id: 1,
        reservationId: 100,
        userId: 1,
        type: "MODIFIED",
        changes: [{ field: "partySize", before: "3", after: "4" }],
        reason: null,
        read: true,
        createdAt: "2026-12-12T09:00:00.000Z",
      },
      {
        id: 2,
        reservationId: 100,
        userId: 1,
        type: "CANCELLED",
        changes: [],
        reason: "Bad weather",
        read: false,
        createdAt: "2026-12-12T10:00:00.000Z",
      },
      {
        id: 3,
        reservationId: 101,
        userId: 2,
        type: "CANCELLED",
        changes: [],
        reason: null,
        read: false,
        createdAt: "2026-12-12T11:00:00.000Z",
      },
    ]);

    app = buildApp(makeUser(1, "mario@example.com", "HIKER"));

    const allRes = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications",
    });
    expect(allRes.statusCode).toBe(200);
    expect(allRes.json()).toHaveLength(2);
    expect(allRes.json().map((n: { id: number }) => n.id)).toEqual([2, 1]);
    expect(allRes.json()[0]).toMatchObject({
      id: 2,
      reservationId: 100,
      type: "CANCELLED",
      reason: "Bad weather",
      read: false,
      reservation: {
        id: 100,
        date: "2026-12-20",
        from: "12:00",
        to: "14:00",
        tableCode: "T4",
        partySize: 4,
        status: "PLACED",
      },
    });

    const unreadRes = await app.inject({
      method: "GET",
      url: "/api/v1/reservation-notifications?unreadOnly=true",
    });
    expect(unreadRes.statusCode).toBe(200);
    expect(unreadRes.json().map((n: { id: number }) => n.id)).toEqual([2]);
  });

  it("marks own notification as read and rejects invalid id or other hiker's notification", async () => {
    await testDb.insert(schema.reservationNotificationsTable).values([
      {
        id: 10,
        reservationId: 100,
        userId: 1,
        type: "MODIFIED",
        changes: [],
        reason: null,
        read: false,
        createdAt: "2026-12-12T10:00:00.000Z",
      },
      {
        id: 11,
        reservationId: 101,
        userId: 2,
        type: "CANCELLED",
        changes: [],
        reason: null,
        read: false,
        createdAt: "2026-12-12T10:00:00.000Z",
      },
    ]);

    app = buildApp(makeUser(1, "mario@example.com", "HIKER"));

    const invalid = await app.inject({
      method: "PATCH",
      url: "/api/v1/reservation-notifications/abc/read",
    });
    expect(invalid.statusCode).toBe(400);

    const otherUser = await app.inject({
      method: "PATCH",
      url: "/api/v1/reservation-notifications/11/read",
    });
    expect(otherUser.statusCode).toBe(404);

    const ok = await app.inject({
      method: "PATCH",
      url: "/api/v1/reservation-notifications/10/read",
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ id: 10, read: true });
  });
});
