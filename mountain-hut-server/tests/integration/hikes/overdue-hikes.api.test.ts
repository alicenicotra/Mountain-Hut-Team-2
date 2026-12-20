import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import argon2 from "argon2";
import { asc, eq } from "drizzle-orm";
import {
  overdueNotificationsTable,
  scheduledNotificationDeliveriesTable,
  scheduledNotificationsTable,
  usersTable,
} from "#src/db/schema";
import { resetTestDatabase } from "../../test-database.ts";
import { loginAndGetCookie } from "../helpers/auth.ts";
import { getMockedDatabase } from "../helpers/db.ts";

vi.mock("#src/db/database", async () => {
  const { createMockDatabaseModule } = await import("../helpers/db.ts");
  return createMockDatabaseModule();
});

const { db: testDb, client, cleanup } = await getMockedDatabase();
const { emailSender } = await import("#src/notifications/sender");
const { createOverdueScheduler } = await import("#src/hikes/overdue-scheduler");
const { buildApp } = await import("#src/server");

const app = buildApp({ logger: false });
const PASSWORD = "overdue-int-password";
let passwordHash: string;
let hikerCookie = "";
let employeeCookie = "";
let wardenCookie = "";

const noopLog = {
  info: vi.fn(),
  error: vi.fn(),
};

function request(
  method: "GET" | "POST" | "PATCH",
  url: string,
  cookie = "",
  body?: object,
) {
  return app.inject({
    method,
    url,
    headers: cookie ? { cookie } : {},
    ...(body ? { payload: body } : {}),
  });
}

async function login(email: string): Promise<string> {
  return loginAndGetCookie(app, email, PASSWORD);
}

async function registerHikeAt(nowMs: number) {
  const departure = new Date(nowMs + 1 * 3_600_000);
  const expectedReturn = new Date(nowMs + 5 * 3_600_000);
  const res = await request("POST", "/api/v1/hikes", hikerCookie, {
    departureAt: departure.toISOString(),
    expectedReturnAt: expectedReturn.toISOString(),
    destination: "Monviso",
    routeDescription: "Via Chiaretto",
    intermediatePoints: ["Lago Chiaretto"],
    emergencyContactPhone: "+393330001111",
  });
  expect(res.statusCode).toBe(201);
  return res.json() as {
    id: number;
    departureAt: string;
    expectedReturnAt: string;
  };
}

beforeAll(async () => {
  await app.ready();
  passwordHash = await argon2.hash(PASSWORD);
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetTestDatabase(client);
  await testDb.insert(usersTable).values([
    {
      email: "hiker@example.com",
      passwordHash,
      name: "Mario",
      surname: "Rossi",
      type: "HIKER",
      phoneNumber: "+393331234567",
    },
    {
      email: "employee@example.com",
      passwordHash,
      name: "Luca",
      surname: "Neri",
      type: "EMPLOYEE",
    },
    {
      email: "warden@example.com",
      passwordHash,
      name: "Giulia",
      surname: "Bianchi",
      type: "WARDEN",
    },
  ]);
  hikerCookie = await login("hiker@example.com");
  employeeCookie = await login("employee@example.com");
  wardenCookie = await login("warden@example.com");
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await app.close();
  await client.close();
  cleanup();
});

describe("MH-123: Overdue hikes full lifecycle integration tests (MH-24)", () => {
  it("schedules 5 jobs on registration, fires alert + warden email at +2h, marks read, and cancels remaining on completion", async () => {
    const t0 = Date.now();
    const sendSpy = vi.spyOn(emailSender, "send").mockResolvedValue(undefined);

    const hike = await registerHikeAt(t0);
    const expectedReturnMs = Date.parse(hike.expectedReturnAt);

    // 5 scheduled jobs (+2h .. +6h) created in DB
    const initialJobs = await testDb
      .select()
      .from(scheduledNotificationsTable)
      .where(eq(scheduledNotificationsTable.hikeId, hike.id))
      .orderBy(asc(scheduledNotificationsTable.sequenceNumber));
    expect(initialJobs).toHaveLength(5);
    expect(initialJobs.map((j) => j.status)).toEqual([
      "PENDING",
      "PENDING",
      "PENDING",
      "PENDING",
      "PENDING",
    ]);

    let currentNow = new Date(expectedReturnMs + 60 * 60 * 1000); // +1h (before +2h threshold)
    const scheduler = createOverdueScheduler({
      log: noopLog,
      now: () => currentNow,
    });

    // At +1h: nothing fires
    await scheduler.runOnce();
    expect(sendSpy).not.toHaveBeenCalled();
    expect(
      (
        await request(
          "GET",
          "/api/v1/hikes/overdue-notifications",
          employeeCookie,
        )
      ).json(),
    ).toEqual([]);

    // At +2h: sequenceNumber 1 fires, emails warden, and appears in staff GET
    currentNow = new Date(expectedReturnMs + 2 * 3_600_000);
    await scheduler.runOnce();

    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "warden@example.com",
        subject: expect.stringContaining(`#${hike.id}`),
        text: expect.stringContaining("Mario Rossi"),
      }),
    );

    const alertsRes = await request(
      "GET",
      "/api/v1/hikes/overdue-notifications",
      wardenCookie,
    );
    expect(alertsRes.statusCode).toBe(200);
    const alerts = alertsRes.json() as Array<{
      id: number;
      hikeId: number;
      sequenceNumber: number;
      hike: { destination: string; hiker: { name: string } };
    }>;
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      hikeId: hike.id,
      sequenceNumber: 1,
      hike: {
        destination: "Monviso",
        hiker: { name: "Mario" },
      },
    });

    // Mark alert as read by staff -> removed from unread GET
    const markRes = await request(
      "PATCH",
      `/api/v1/hikes/overdue-notifications/${alerts[0].id}/read`,
      employeeCookie,
    );
    expect(markRes.statusCode).toBe(200);
    expect(markRes.json()).toEqual({ id: alerts[0].id, read: true });
    expect(
      (
        await request(
          "GET",
          "/api/v1/hikes/overdue-notifications",
          employeeCookie,
        )
      ).json(),
    ).toEqual([]);

    // Hiker confirms safe arrival -> remaining PENDING jobs become CANCELLED
    // and the wardens get a "hiker returned" email
    const completeRes = await request(
      "PATCH",
      `/api/v1/hikes/${hike.id}/complete`,
      hikerCookie,
    );
    expect(completeRes.statusCode).toBe(200);

    expect(sendSpy).toHaveBeenCalledTimes(2);
    expect(sendSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        to: "warden@example.com",
        subject: expect.stringContaining(`Hiker returned safely for hike #${hike.id}`),
        text: expect.stringContaining("Mario Rossi"),
        html: expect.stringContaining("The emergency is solved"),
      }),
    );

    const jobsAfterComplete = await testDb
      .select()
      .from(scheduledNotificationsTable)
      .where(eq(scheduledNotificationsTable.hikeId, hike.id))
      .orderBy(asc(scheduledNotificationsTable.sequenceNumber));
    expect(jobsAfterComplete.map((j) => j.status)).toEqual([
      "SENT",
      "CANCELLED",
      "CANCELLED",
      "CANCELLED",
      "CANCELLED",
    ]);

    // Staff receive one pop-up notice that the emergency is solved
    const resolvedRes = await request(
      "GET",
      "/api/v1/hikes/overdue-notifications/resolved",
      employeeCookie,
    );
    expect(resolvedRes.statusCode).toBe(200);
    const [resolved] = resolvedRes.json() as Array<{
      id: number;
      hikeId: number;
      resolvedAt: string;
      hike: { id: number; destination: string; completedAt: string };
    }>;
    expect(resolved).toMatchObject({
      hikeId: hike.id,
      resolvedAt: expect.any(String),
      hike: {
        id: hike.id,
        destination: "Monviso",
        completedAt: expect.any(String),
      },
    });
    const resolveMark = await request(
      "PATCH",
      `/api/v1/hikes/overdue-notifications/resolved/${resolved.id}/read`,
      wardenCookie,
    );
    expect(resolveMark.statusCode).toBe(200);
    expect(resolveMark.json()).toEqual({ id: resolved.id, read: true });
    expect(
      (
        await request(
          "GET",
          "/api/v1/hikes/overdue-notifications/resolved",
          employeeCookie,
        )
      ).json(),
    ).toEqual([]);

    // Subsequent scheduler ticks after +4h do not send any further emails
    currentNow = new Date(expectedReturnMs + 4 * 3_600_000);
    await scheduler.runOnce();
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });

  it("coalesces missed due jobs on misfire (only latest fires) and keeps in-app alert when email delivery fails", async () => {
    const t0 = Date.now();
    const sendSpy = vi
      .spyOn(emailSender, "send")
      .mockRejectedValueOnce(new Error("SMTP offline"))
      .mockResolvedValueOnce(undefined);

    const hike = await registerHikeAt(t0);
    const expectedReturnMs = Date.parse(hike.expectedReturnAt);

    // Jump straight to +5h (jobs 1, 2, 3, 4 are all due)
    let currentNow = new Date(expectedReturnMs + 5 * 3_600_000);
    const scheduler = createOverdueScheduler({
      log: noopLog,
      now: () => currentNow,
    });

    await scheduler.runOnce();

    // Only job 4 (latest due) was attempted; jobs 1..3 were cancelled
    const jobs = await testDb
      .select()
      .from(scheduledNotificationsTable)
      .where(eq(scheduledNotificationsTable.hikeId, hike.id))
      .orderBy(asc(scheduledNotificationsTable.sequenceNumber));
    expect(jobs.map((j) => j.status)).toEqual([
      "CANCELLED",
      "CANCELLED",
      "CANCELLED",
      "PENDING", // stays PENDING to retry because SMTP failed
      "PENDING",
    ]);

    // Delivery failure was recorded, AND in-app alert was still created for staff
    const deliveries = await testDb
      .select()
      .from(scheduledNotificationDeliveriesTable);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({
      recipientEmail: "warden@example.com",
      status: "FAILED",
      lastError: "SMTP offline",
    });

    const alertsRes = await request(
      "GET",
      "/api/v1/hikes/overdue-notifications",
      employeeCookie,
    );
    expect(alertsRes.statusCode).toBe(200);
    expect(alertsRes.json()).toHaveLength(1);
    expect(alertsRes.json()[0].sequenceNumber).toBe(4);

    // After retry delay (+11 min), job 4 retries and succeeds without duplicating the in-app alert
    currentNow = new Date(currentNow.getTime() + 11 * 60 * 1000);
    await scheduler.runOnce();
    expect(sendSpy).toHaveBeenCalledTimes(2);

    const storedAlerts = await testDb
      .select()
      .from(overdueNotificationsTable)
      .where(eq(overdueNotificationsTable.hikeId, hike.id));
    expect(storedAlerts).toHaveLength(1);

    // Completing the hike hides its unread alert from GET /overdue-notifications
    // and sends the returned email after the retried overdue one
    const completeRes = await request(
      "PATCH",
      `/api/v1/hikes/${hike.id}/complete`,
      hikerCookie,
    );
    expect(completeRes.statusCode).toBe(200);
    expect(
      (
        await request(
          "GET",
          "/api/v1/hikes/overdue-notifications",
          employeeCookie,
        )
      ).json(),
    ).toEqual([]);
    expect(sendSpy).toHaveBeenCalledTimes(3);
    expect(sendSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        to: "warden@example.com",
        subject: `Hiker returned safely for hike #${hike.id}`,
      }),
    );
  });

  it("enforces staff-only access and 404/400 on overdue notification endpoints", async () => {
    expect(
      (await request("GET", "/api/v1/hikes/overdue-notifications")).statusCode,
    ).toBe(401);
    expect(
      (await request("GET", "/api/v1/hikes/overdue-notifications", hikerCookie))
        .statusCode,
    ).toBe(403);
    expect(
      (await request("PATCH", "/api/v1/hikes/overdue-notifications/1/read"))
        .statusCode,
    ).toBe(401);
    expect(
      (
        await request(
          "PATCH",
          "/api/v1/hikes/overdue-notifications/1/read",
          hikerCookie,
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await request(
          "PATCH",
          "/api/v1/hikes/overdue-notifications/abc/read",
          employeeCookie,
        )
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await request(
          "PATCH",
          "/api/v1/hikes/overdue-notifications/9999/read",
          employeeCookie,
        )
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await request(
          "GET",
          "/api/v1/hikes/overdue-notifications/resolved",
        )
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await request(
          "GET",
          "/api/v1/hikes/overdue-notifications/resolved",
          hikerCookie,
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await request(
          "GET",
          "/api/v1/hikes/overdue-notifications/resolved",
          employeeCookie,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await request(
          "PATCH",
          "/api/v1/hikes/overdue-notifications/resolved/1/read",
        )
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await request(
          "PATCH",
          "/api/v1/hikes/overdue-notifications/resolved/1/read",
          hikerCookie,
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await request(
          "PATCH",
          "/api/v1/hikes/overdue-notifications/resolved/9999/read",
          employeeCookie,
        )
      ).statusCode,
    ).toBe(404);
  });
});
