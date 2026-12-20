import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Client } from "@libsql/client";
import { asc, eq } from "drizzle-orm";

import {
  hikesTable,
  overdueNotificationsTable,
  scheduledNotificationsTable,
  usersTable,
} from "#src/db/schema";
import { buildOverdueNotificationJobs } from "#src/hikes/overdue-notifications";
import { resetTestDatabase } from "../../test-database.ts";

vi.mock("#src/db/database", async () => {
  const { createIsolatedTestDatabase } = await import("../../test-database.ts");
  const { db, client, cleanup } = createIsolatedTestDatabase();
  return { db, __testClient: client, __testCleanup: cleanup };
});

// The email itself has its own tests (MH-203)
vi.mock("#src/notifications/overdue-hike-email", () => ({
  sendOverdueHikeEmail: vi.fn(),
}));

const {
  db,
  __testClient: client,
  __testCleanup: cleanup,
} = (await import("#src/db/database")) as unknown as {
  db: (typeof import("#src/db/database"))["db"];
  __testClient: Client;
  __testCleanup: () => void;
};
const { sendOverdueHikeEmail } =
  await import("#src/notifications/overdue-hike-email");
const { CHECK_INTERVAL_MS, RETRY_DELAY_MS, createOverdueScheduler } =
  await import("#src/hikes/overdue-scheduler");

// Every hike of these tests is expected back at 16:00 UTC
const RETURN = "2030-06-15T16:00:00.000Z";
const at = (time: string) => new Date(`2030-06-15T${time}:00.000Z`);

const sendEmail =
  vi.fn<(hikeId: number, sequenceNumber: number) => Promise<void>>();
const log = { info: vi.fn(), error: vi.fn() };
let clock: Date;

const newScheduler = () =>
  createOverdueScheduler({ log, sendEmail, now: () => clock });
let scheduler: ReturnType<typeof newScheduler>;

async function addHike(id: number, completedAt: string | null = null) {
  await db.insert(hikesTable).values({
    id,
    userId: 1,
    departureAt: "2030-06-15T08:00:00.000Z",
    expectedReturnAt: RETURN,
    destination: "Monviso",
    routeDescription: "Via Lago Chiaretto",
    intermediatePoints: [],
    completedAt,
  });
  await db
    .insert(scheduledNotificationsTable)
    .values(buildOverdueNotificationJobs(id, RETURN));
}

const complete = (id: number) =>
  db
    .update(hikesTable)
    .set({ completedAt: clock.toISOString() })
    .where(eq(hikesTable.id, id));

/** Statuses of the five jobs, by sequence number. */
async function statuses(hikeId: number) {
  const jobs = await db
    .select({ status: scheduledNotificationsTable.status })
    .from(scheduledNotificationsTable)
    .where(eq(scheduledNotificationsTable.hikeId, hikeId))
    .orderBy(asc(scheduledNotificationsTable.sequenceNumber));
  return jobs.map((job) => job.status);
}

const popups = () =>
  db
    .select({
      hikeId: overdueNotificationsTable.hikeId,
      sequenceNumber: overdueNotificationsTable.sequenceNumber,
      createdAt: overdueNotificationsTable.createdAt,
      read: overdueNotificationsTable.read,
    })
    .from(overdueNotificationsTable)
    .orderBy(asc(overdueNotificationsTable.id));

const popup = (hikeId: number, sequenceNumber: number, createdAt: Date) => ({
  hikeId,
  sequenceNumber,
  createdAt: createdAt.toISOString(),
  read: false,
});

const pending = (count: number) => Array<string>(count).fill("PENDING");

/** An email that is still being sent until `finish` is called. */
function slowEmail() {
  let finish!: () => void;
  sendEmail.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  return { finish };
}

beforeEach(async () => {
  await resetTestDatabase(client);
  await db.insert(usersTable).values({
    id: 1,
    email: "anna@example.com",
    passwordHash: "hash",
    name: "Anna",
    surname: "Alpine",
    type: "HIKER",
    phoneNumber: "+39000001",
  });
  sendEmail.mockReset().mockResolvedValue(undefined);
  log.info.mockReset();
  log.error.mockReset();
  clock = at("12:00");
  scheduler = newScheduler();
});

afterEach(async () => {
  await scheduler.stop();
  vi.useRealTimers();
});

afterAll(async () => {
  await client.close();
  cleanup();
});

describe("MH-202 when the alerts are sent", () => {
  it("sends nothing until 2 hours after the expected return", async () => {
    await addHike(10);

    clock = new Date(at("18:00").getTime() - 1);
    await scheduler.runOnce();

    expect(sendEmail).not.toHaveBeenCalled();
    expect(await statuses(10)).toEqual(pending(5));
  });

  it("sends the first alert exactly 2 hours after the expected return, once", async () => {
    await addHike(10);

    clock = at("18:00");
    await scheduler.runOnce();
    await scheduler.runOnce();
    clock = at("18:59");
    await scheduler.runOnce();

    expect(sendEmail).toHaveBeenCalledExactlyOnceWith(10, 1);
    expect(await statuses(10)).toEqual(["SENT", ...pending(4)]);
  });

  it("sends one alert every hour from +2h to +6h, then no more", async () => {
    await addHike(10);

    for (const time of ["18:00", "19:00", "20:00", "21:00", "22:00", "23:00"]) {
      clock = at(time);
      await scheduler.runOnce();
    }

    expect(sendEmail.mock.calls).toEqual([
      [10, 1],
      [10, 2],
      [10, 3],
      [10, 4],
      [10, 5],
    ]);
    expect(await statuses(10)).toEqual(Array(5).fill("SENT"));
  });

  it("alerts for every overdue hike", async () => {
    await addHike(10);
    await addHike(11);

    clock = at("18:00");
    await scheduler.runOnce();

    expect(sendEmail.mock.calls).toEqual([
      [10, 1],
      [11, 1],
    ]);
  });

  it("uses the email of MH-203 and the real time by default", async () => {
    await addHike(10);
    await db
      .update(scheduledNotificationsTable)
      .set({ fireAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(scheduledNotificationsTable.sequenceNumber, 1));

    await createOverdueScheduler({ log }).runOnce();

    expect(sendOverdueHikeEmail).toHaveBeenCalledExactlyOnceWith(10, 1);
    expect(await statuses(10)).toEqual(["SENT", ...pending(4)]);
  });
});

describe("MH-202 hikes that are over", () => {
  it("cancels all the jobs of a completed hike without sending anything", async () => {
    await addHike(10, "2030-06-15T15:30:00.000Z");
    await addHike(11);

    clock = at("18:00");
    await scheduler.runOnce();

    expect(sendEmail).toHaveBeenCalledExactlyOnceWith(11, 1);
    expect(await statuses(10)).toEqual(Array(5).fill("CANCELLED"));
    // The next alerts of the other hikers must survive
    expect(await statuses(11)).toEqual(["SENT", ...pending(4)]);
  });

  it("stops when the hiker confirms the arrival between two alerts", async () => {
    await addHike(10);
    clock = at("18:00");
    await scheduler.runOnce();

    clock = at("18:30");
    await complete(10);
    clock = at("19:00");
    await scheduler.runOnce();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    // What was sent stays SENT
    expect(await statuses(10)).toEqual(["SENT", ...Array(4).fill("CANCELLED")]);
  });

  it("does not alert for a hike confirmed while another email was being sent", async () => {
    await addHike(10);
    await addHike(11);
    clock = at("18:00");
    sendEmail.mockImplementationOnce(async () => {
      await complete(11);
    });

    await scheduler.runOnce();

    expect(sendEmail).toHaveBeenCalledExactlyOnceWith(10, 1);
    expect(await statuses(11)).toEqual(Array(5).fill("CANCELLED"));
  });
});

describe("MH-202 after the server was down (course issue #52)", () => {
  it("sends only the latest of the missed alerts", async () => {
    await addHike(10);

    clock = at("20:30");
    await scheduler.runOnce();

    expect(sendEmail).toHaveBeenCalledExactlyOnceWith(10, 3);
    expect(await statuses(10)).toEqual([
      "CANCELLED",
      "CANCELLED",
      "SENT",
      ...pending(2),
    ]);

    // and goes on with the next one at its time
    clock = at("21:00");
    await scheduler.runOnce();
    expect(sendEmail).toHaveBeenLastCalledWith(10, 4);
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it("sends one alert even after all five thresholds", async () => {
    await addHike(10);

    clock = new Date("2030-06-17T09:00:00.000Z");
    await scheduler.runOnce();

    expect(sendEmail).toHaveBeenCalledExactlyOnceWith(10, 5);
    expect(await statuses(10)).toEqual([...Array(4).fill("CANCELLED"), "SENT"]);
  });
});

describe("MH-202 in-app pop-ups", () => {
  it("saves one unread pop-up for each alert", async () => {
    await addHike(10);

    for (const time of ["17:59", "18:00", "18:01", "19:00"]) {
      clock = at(time);
      await scheduler.runOnce();
    }

    expect(await popups()).toEqual([
      popup(10, 1, at("18:00")),
      popup(10, 2, at("19:00")),
    ]);
  });

  it("saves none for a hike that is over", async () => {
    await addHike(10, "2030-06-15T15:30:00.000Z");

    clock = at("18:00");
    await scheduler.runOnce();

    expect(await popups()).toEqual([]);
  });

  it("saves only the latest after the server was down", async () => {
    await addHike(10);

    clock = at("20:30");
    await scheduler.runOnce();

    expect(await popups()).toEqual([popup(10, 3, at("20:30"))]);
  });

  it("is saved before the email is sent, and even if the email fails", async () => {
    await addHike(10);
    clock = at("18:00");
    let savedBeforeEmail: unknown;
    sendEmail.mockImplementationOnce(async () => {
      savedBeforeEmail = await popups();
      throw new Error("SMTP down");
    });

    await scheduler.runOnce();

    expect(savedBeforeEmail).toEqual([popup(10, 1, at("18:00"))]);
    expect(await popups()).toEqual([popup(10, 1, at("18:00"))]);
    expect(await statuses(10)).toEqual(pending(5));
  });

  it("is not saved again when the email is retried, and stays read", async () => {
    await addHike(10);
    clock = at("18:00");
    sendEmail.mockRejectedValueOnce(new Error("SMTP down"));
    await scheduler.runOnce();
    await db.update(overdueNotificationsTable).set({ read: true });

    clock = at("18:30");
    await scheduler.runOnce();

    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(await popups()).toEqual([
      { ...popup(10, 1, at("18:00")), read: true },
    ]);
    expect(await statuses(10)).toEqual(["SENT", ...pending(4)]);
  });

  it("must exist before the job can become SENT", async () => {
    await addHike(10);
    clock = at("18:00");
    vi.spyOn(db, "insert").mockImplementationOnce(() => {
      throw new Error("database is locked");
    });

    await scheduler.runOnce();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(await statuses(10)).toEqual(pending(5));

    // No email was attempted, so the next check does not wait
    clock = at("18:01");
    await scheduler.runOnce();
    expect(await popups()).toEqual([popup(10, 1, at("18:01"))]);
    expect(await statuses(10)).toEqual(["SENT", ...pending(4)]);
  });

  it("accepts only the five alerts of the story", async () => {
    await addHike(10);
    for (const sequenceNumber of [0, 6]) {
      await expect(
        db.insert(overdueNotificationsTable).values({
          hikeId: 10,
          sequenceNumber,
          createdAt: RETURN,
        }),
      ).rejects.toThrow();
    }
  });
});

describe("MH-202 when the email fails", () => {
  it("keeps the job pending and tries again only after the retry delay", async () => {
    await addHike(10);
    sendEmail.mockRejectedValueOnce(new Error("SMTP down"));

    clock = at("18:00");
    await scheduler.runOnce();
    expect(await statuses(10)).toEqual(pending(5));
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      { hikeId: 10, reason: "SMTP down" },
      "Overdue hike alert failed",
    );

    clock = new Date(at("18:00").getTime() + RETRY_DELAY_MS - 1);
    await scheduler.runOnce();
    expect(sendEmail).toHaveBeenCalledTimes(1);

    clock = new Date(at("18:00").getTime() + RETRY_DELAY_MS);
    await scheduler.runOnce();
    expect(sendEmail.mock.calls).toEqual([
      [10, 1],
      [10, 1],
    ]);
    expect(await statuses(10)).toEqual(["SENT", ...pending(4)]);
  });

  it("does not wait for the retry of an alert when the next one is due", async () => {
    await addHike(10);
    sendEmail.mockRejectedValueOnce(new Error("SMTP down"));
    clock = new Date(at("19:00").getTime() - 60_000);
    await scheduler.runOnce();

    clock = at("19:00");
    await scheduler.runOnce();

    expect(sendEmail.mock.calls).toEqual([
      [10, 1],
      [10, 2],
    ]);
    expect(await statuses(10)).toEqual(["CANCELLED", "SENT", ...pending(3)]);
  });

  it("does not try again when the hiker arrives meanwhile", async () => {
    await addHike(10);
    sendEmail.mockRejectedValueOnce(new Error("SMTP down"));
    clock = at("18:00");
    await scheduler.runOnce();

    await complete(10);
    clock = at("18:30");
    await scheduler.runOnce();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(await statuses(10)).toEqual(Array(5).fill("CANCELLED"));
  });

  it("still alerts for the other hikes", async () => {
    await addHike(10);
    await addHike(11);
    sendEmail.mockRejectedValueOnce("not even an Error");

    clock = at("18:00");
    await scheduler.runOnce();

    expect(sendEmail.mock.calls).toEqual([
      [10, 1],
      [11, 1],
    ]);
    expect(await statuses(10)).toEqual(pending(5));
    expect(await statuses(11)).toEqual(["SENT", ...pending(4)]);
    expect(log.error).toHaveBeenCalledWith(
      { hikeId: 10, reason: "not even an Error" },
      "Overdue hike alert failed",
    );
  });

  it("tries again after a restart of the server", async () => {
    await addHike(10);
    sendEmail.mockRejectedValueOnce(new Error("SMTP down"));
    clock = at("18:00");
    await scheduler.runOnce();

    await newScheduler().runOnce();

    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(await statuses(10)).toEqual(["SENT", ...pending(4)]);
  });

  it("survives a check that cannot read the database", async () => {
    await addHike(10);
    clock = at("18:00");
    vi.spyOn(db, "select").mockImplementationOnce(() => {
      throw new Error("database is locked");
    });

    await scheduler.runOnce();
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      { reason: "database is locked" },
      "Overdue hikes check failed",
    );

    await scheduler.runOnce();
    expect(sendEmail).toHaveBeenCalledExactlyOnceWith(10, 1);
  });
});

describe("MH-202 running with the server", () => {
  it("checks at the start and then every minute", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await addHike(10);

    // Overdue since before the start
    clock = at("18:00");
    scheduler.start();
    await scheduler.runOnce();
    expect(sendEmail).toHaveBeenCalledExactlyOnceWith(10, 1);

    clock = at("19:00");
    vi.advanceTimersByTime(CHECK_INTERVAL_MS - 1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await scheduler.runOnce();
    expect(sendEmail).toHaveBeenLastCalledWith(10, 2);
    expect(CHECK_INTERVAL_MS).toBe(60_000);
  });

  it("starts only one timer when started twice", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });

    scheduler.start();
    scheduler.start();

    expect(vi.getTimerCount()).toBe(1);
  });

  it("never runs two checks together", async () => {
    await addHike(10);
    clock = at("18:00");
    const email = slowEmail();

    const first = scheduler.runOnce();
    const second = scheduler.runOnce();
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));
    email.finish();
    await Promise.all([first, second]);

    expect(second).toBe(first);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("counts the retry delay from the end of a slow attempt", async () => {
    await addHike(10);
    clock = at("18:00");
    sendEmail.mockImplementationOnce(async () => {
      clock = at("18:05"); // the SMTP server took 5 minutes to fail
      throw new Error("timeout");
    });
    await scheduler.runOnce();

    clock = at("18:14");
    await scheduler.runOnce();
    expect(sendEmail).toHaveBeenCalledTimes(1);
    clock = at("18:15");
    await scheduler.runOnce();
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it("stops the timer, waits for the email being sent and starts no other", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await addHike(10);
    await addHike(11);
    clock = at("18:00");
    const email = slowEmail();
    scheduler.start();
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));

    let stopped = false;
    const stopping = scheduler.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    email.finish();
    await stopping;
    expect(await statuses(10)).toEqual(["SENT", ...pending(4)]);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(await statuses(11)).toEqual(pending(5));
  });

  it("can be started again after a stop", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await addHike(10);
    scheduler.start();
    await scheduler.stop();

    clock = at("18:00");
    scheduler.start();
    await scheduler.runOnce();

    expect(sendEmail).toHaveBeenCalledExactlyOnceWith(10, 1);
  });
});
