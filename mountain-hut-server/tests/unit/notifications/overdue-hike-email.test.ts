import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@libsql/client";
import { asc, eq } from "drizzle-orm";

import {
  hikesTable,
  scheduledNotificationDeliveriesTable,
  scheduledNotificationsTable,
  usersTable,
} from "#src/db/schema";
import { buildOverdueNotificationJobs } from "#src/hikes/overdue-notifications";
import type { EmailSender } from "#src/notifications/sender";
import { resetTestDatabase } from "../../test-database.ts";

vi.mock("#src/db/database", async () => {
  const { createIsolatedTestDatabase } = await import("../../test-database.ts");
  const { db, client, cleanup } = createIsolatedTestDatabase();
  return { db, __testClient: client, __testCleanup: cleanup };
});

const {
  db,
  __testClient: client,
  __testCleanup: cleanup,
} = (await import("#src/db/database")) as unknown as {
  db: (typeof import("#src/db/database"))["db"];
  __testClient: Client;
  __testCleanup: () => void;
};
const { renderOverdueHikeEmail, sendOverdueHikeEmail } =
  await import("#src/notifications/overdue-hike-email");

const details = {
  hikeId: 42,
  overdueHours: 4 as const,
  hikerName: "Alex <script>",
  hikerSurname: "O'Neil & Rossi",
  hikerEmail: "alex@example.test",
  hikerPhoneNumber: "+390001234567",
  departureAt: "2030-06-15T08:00:00.000Z",
  expectedReturnAt: "2030-06-15T16:00:00.000Z",
  destination: "Monviso <summit>",
  routeDescription: "Via Chiaretto & the east ridge",
  intermediatePoints: ["Lago Chiaretto", "Viso Mozzo"],
  emergencyContactPhone: "+390009876543",
};

const hike = {
  userId: 1,
  departureAt: details.departureAt,
  expectedReturnAt: details.expectedReturnAt,
  destination: details.destination,
  routeDescription: details.routeDescription,
  intermediatePoints: details.intermediatePoints,
  emergencyContactPhone: details.emergencyContactPhone,
};

beforeEach(async () => {
  await resetTestDatabase(client);
  await db.insert(usersTable).values([
    {
      id: 1,
      email: details.hikerEmail,
      passwordHash: "hash",
      name: details.hikerName,
      surname: details.hikerSurname,
      phoneNumber: details.hikerPhoneNumber,
      type: "HIKER",
    },
    {
      id: 2,
      email: "warden.one@example.test",
      passwordHash: "hash",
      name: "Warden",
      surname: "One",
      type: "WARDEN",
    },
    {
      id: 3,
      email: "employee@example.test",
      passwordHash: "hash",
      name: "Employee",
      surname: "One",
      type: "EMPLOYEE",
    },
    {
      id: 4,
      email: "warden.two@example.test",
      passwordHash: "hash",
      name: "Warden",
      surname: "Two",
      type: "WARDEN",
    },
  ]);
  const [insertedHike] = await db.insert(hikesTable).values(hike).returning({
    id: hikesTable.id,
    expectedReturnAt: hikesTable.expectedReturnAt,
  });
  await db
    .insert(scheduledNotificationsTable)
    .values(
      buildOverdueNotificationJobs(
        insertedHike.id,
        insertedHike.expectedReturnAt,
      ),
    );
});

afterAll(async () => {
  await client.close();
  cleanup();
});

describe("overdue hike email", () => {
  it("renders hike and contact details and escapes dynamic HTML", () => {
    const email = renderOverdueHikeEmail(details);

    expect(email.subject).toBe("Overdue hiker alert for hike #42");
    expect(email.text).toContain("Hiker: Alex <script> O'Neil & Rossi");
    expect(email.text).toContain("Hiker email: alex@example.test");
    expect(email.text).toContain("Hiker phone: +390001234567");
    expect(email.text).toContain("Emergency contact phone: +390009876543");
    expect(email.text).toContain("Destination: Monviso <summit>");
    expect(email.text).toContain("Route: Via Chiaretto & the east ridge");
    expect(email.text).toContain(
      "Intermediate points: Lago Chiaretto, Viso Mozzo",
    );
    expect(email.text).toContain("Overdue threshold: 4 hours");
    expect(email.html).toContain("Alex &lt;script&gt; O'Neil &amp; Rossi");
    expect(email.html).toContain("Monviso &lt;summit&gt;");
    expect(email.html).toContain("Via Chiaretto &amp; the east ridge");
  });

  it("labels unavailable contact details and empty passage points", () => {
    const email = renderOverdueHikeEmail({
      ...details,
      hikerSurname: null,
      hikerEmail: null,
      hikerPhoneNumber: null,
      intermediatePoints: [],
      emergencyContactPhone: null,
    });

    expect(email.text).toContain("Hiker: Alex <script>");
    expect(email.text).toContain("Hiker email: Not provided");
    expect(email.text).toContain("Hiker phone: Not provided");
    expect(email.text).toContain("Emergency contact phone: Not provided");
    expect(email.text).toContain("Intermediate points: None");
  });

  it.each([
    [1, 2],
    [2, 3],
    [3, 4],
    [4, 5],
    [5, 6],
  ])(
    "sends sequence %i as the +%i hour alert to WARDEN recipients only",
    async (sequenceNumber, overdueHours) => {
      const sender: EmailSender = {
        send: vi.fn().mockResolvedValue(undefined),
      };

      await sendOverdueHikeEmail(1, sequenceNumber, sender);

      expect(sender.send).toHaveBeenCalledTimes(2);
      expect(
        vi.mocked(sender.send).mock.calls.map(([message]) => message.to),
      ).toEqual(["warden.one@example.test", "warden.two@example.test"]);
      expect(vi.mocked(sender.send).mock.calls[0][0].subject).toBe(
        "Overdue hiker alert for hike #1",
      );
      expect(vi.mocked(sender.send).mock.calls[0][0].text).toContain(
        `Overdue threshold: ${overdueHours} hours`,
      );
    },
  );

  it("fails explicitly when no WARDEN email addresses are available", async () => {
    await db.delete(usersTable).where(eq(usersTable.type, "WARDEN"));
    const sender: EmailSender = { send: vi.fn() };

    await expect(sendOverdueHikeEmail(1, 1, sender)).rejects.toThrow(
      "No WARDEN email recipients are configured",
    );
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("fails when the hike does not exist", async () => {
    const sender: EmailSender = { send: vi.fn() };

    await expect(sendOverdueHikeEmail(999, 1, sender)).rejects.toThrow(
      "Hike 999 was not found",
    );
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("rejects invalid reminder sequence numbers", async () => {
    const sender: EmailSender = { send: vi.fn() };

    await expect(sendOverdueHikeEmail(1, 6, sender)).rejects.toThrow(
      RangeError,
    );
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("tracks failures per recipient and retries only failed deliveries", async () => {
    const sender: EmailSender = {
      send: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("SMTP unavailable"))
        .mockResolvedValueOnce(undefined),
    };

    await expect(sendOverdueHikeEmail(1, 1, sender)).rejects.toThrow(
      "Failed to send overdue email for hike 1 to 1 WARDEN recipient(s)",
    );
    expect(sender.send).toHaveBeenCalledTimes(2);

    const firstAttempt = await db
      .select({
        recipientEmail: scheduledNotificationDeliveriesTable.recipientEmail,
        status: scheduledNotificationDeliveriesTable.status,
        lastError: scheduledNotificationDeliveriesTable.lastError,
      })
      .from(scheduledNotificationDeliveriesTable)
      .orderBy(asc(scheduledNotificationDeliveriesTable.recipientEmail));
    expect(firstAttempt).toEqual([
      {
        recipientEmail: "warden.one@example.test",
        status: "SENT",
        lastError: null,
      },
      {
        recipientEmail: "warden.two@example.test",
        status: "FAILED",
        lastError: "SMTP unavailable",
      },
    ]);

    await sendOverdueHikeEmail(1, 1, sender);

    expect(sender.send).toHaveBeenCalledTimes(3);
    expect(vi.mocked(sender.send).mock.calls[2][0].to).toBe(
      "warden.two@example.test",
    );
    const finalDeliveries = await db
      .select({
        status: scheduledNotificationDeliveriesTable.status,
        lastError: scheduledNotificationDeliveriesTable.lastError,
      })
      .from(scheduledNotificationDeliveriesTable);
    expect(finalDeliveries).toEqual([
      { status: "SENT", lastError: null },
      { status: "SENT", lastError: null },
    ]);
  });
});
