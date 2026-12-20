import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { hikesTable, usersTable } from "#src/db/schema";
import type { EmailSender } from "#src/notifications/sender";
import { getMockedDatabase } from "../../integration/helpers/db.ts";
import { resetTestDatabase } from "../../test-database.ts";
import { seedUser } from "../../utils.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } =
    await import("../../integration/helpers/db.ts");
  return createMockDatabaseModule();
});

const { db, client, cleanup } = await getMockedDatabase();
const { renderHikerReturnedEmail, sendHikerReturnedEmail } =
  await import("#src/notifications/hiker-returned-email");

const hike = {
  userId: 1,
  departureAt: "2030-06-15T08:00:00.000Z",
  expectedReturnAt: "2030-06-15T16:00:00.000Z",
  destination: "Monviso <summit>",
  routeDescription: "Via Chiaretto & the east ridge",
  intermediatePoints: ["Lago Chiaretto", "Viso Mozzo"],
  emergencyContactPhone: "+390009876543",
};

const details = {
  hikeId: 42,
  returnedAt: "2030-06-15T19:30:00.000Z",
  hikerName: "Alex <script>",
  hikerSurname: "O'Neil & Rossi",
  hikerEmail: "alex@example.test",
  hikerPhoneNumber: "+390001234567",
  ...hike,
};

beforeEach(async () => {
  await resetTestDatabase(client);
  await seedUser(db, {
    id: 1,
    email: details.hikerEmail,
    passwordHash: "hash",
    name: details.hikerName,
    surname: details.hikerSurname,
    phoneNumber: details.hikerPhoneNumber,
    type: "HIKER",
  });
  await seedUser(db, {
    id: 2,
    email: "warden.one@example.test",
    passwordHash: "hash",
    name: "Warden",
    surname: "One",
    type: "WARDEN",
  });
  await seedUser(db, {
    id: 3,
    email: "employee@example.test",
    passwordHash: "hash",
    name: "Employee",
    surname: "One",
    type: "EMPLOYEE",
  });
  await seedUser(db, {
    id: 4,
    email: "warden.two@example.test",
    passwordHash: "hash",
    name: "Warden",
    surname: "Two",
    type: "WARDEN",
  });
  await db.insert(hikesTable).values(hike);
});

afterAll(async () => {
  await client.close();
  cleanup();
});

describe("hiker returned email", () => {
  it("renders that the emergency is solved and escapes dynamic HTML", () => {
    const email = renderHikerReturnedEmail(details);

    expect(email.subject).toBe("Hiker returned safely for hike #42");
    expect(email.text).toContain(
      "The overdue hiker has confirmed a safe return. The emergency is solved.",
    );
    expect(email.text).toContain("Hiker: Alex <script> O'Neil & Rossi");
    expect(email.text).toContain("Hiker email: alex@example.test");
    expect(email.text).toContain("Hiker phone: +390001234567");
    expect(email.text).toContain("Emergency contact phone: +390009876543");
    expect(email.text).toContain("Destination: Monviso <summit>");
    expect(email.text).toContain("Route: Via Chiaretto & the east ridge");
    expect(email.text).toContain(
      "Intermediate points: Lago Chiaretto, Viso Mozzo",
    );
    expect(email.text).toContain("Hike ID: 42");
    expect(email.html).toContain("The emergency is solved");
    expect(email.html).toContain("Alex &lt;script&gt; O'Neil &amp; Rossi");
    expect(email.html).toContain("Monviso &lt;summit&gt;");
    expect(email.html).toContain("Via Chiaretto &amp; the east ridge");
  });

  it("labels unavailable contact details and empty passage points", () => {
    const email = renderHikerReturnedEmail({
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

  it("sends the returned email to WARDEN recipients only", async () => {
    const sender: EmailSender = {
      send: vi.fn().mockResolvedValue(undefined),
    };

    await sendHikerReturnedEmail(1, details.returnedAt, sender);

    expect(sender.send).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(sender.send).mock.calls.map(([message]) => message.to),
    ).toEqual(["warden.one@example.test", "warden.two@example.test"]);
    const message = vi.mocked(sender.send).mock.calls[0][0];
    expect(message.subject).toBe("Hiker returned safely for hike #1");
    expect(message.text).toContain("Returned:");
    expect(message.html).toContain("The emergency is solved");
  });

  it("reports every failed recipient after trying all of them", async () => {
    const sender: EmailSender = {
      send: vi
        .fn()
        .mockRejectedValueOnce(new Error("SMTP offline"))
        .mockResolvedValueOnce(undefined),
    };

    await expect(
      sendHikerReturnedEmail(1, details.returnedAt, sender),
    ).rejects.toThrow(
      "Failed to send hiker returned email for hike 1 to 1 WARDEN recipient(s)",
    );
    expect(sender.send).toHaveBeenCalledTimes(2);
  });

  it("fails explicitly when no WARDEN email addresses are available", async () => {
    await db.delete(usersTable).where(eq(usersTable.type, "WARDEN"));
    const sender: EmailSender = { send: vi.fn() };

    await expect(
      sendHikerReturnedEmail(1, details.returnedAt, sender),
    ).rejects.toThrow("No WARDEN email recipients are configured");
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("fails when the hike does not exist", async () => {
    const sender: EmailSender = { send: vi.fn() };

    await expect(
      sendHikerReturnedEmail(999, details.returnedAt, sender),
    ).rejects.toThrow("Hike 999 was not found");
    expect(sender.send).not.toHaveBeenCalled();
  });
});
