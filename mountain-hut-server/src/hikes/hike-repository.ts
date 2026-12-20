import { hikerContact, hikerContactProjection } from "./hiker-contact.ts";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNull,
  lte,
  lt,
  sql,
  gt,
  type SQL,
} from "drizzle-orm";

import { db } from "#src/db/database";
import {
  hikePartyMembersTable,
  hikesTable,
  scheduledNotificationsTable,
  usersTable,
} from "#src/db/schema";
import type { RegisterHikeInput, StaffHikeQuery } from "#src/hikes/hike-schema";
import { buildOverdueNotificationJobs } from "#src/hikes/overdue-notifications";

export class HikeRepository {
  /** Only the authenticated user's id may be used; never trust a client userId. */
  static async registerHike(userId: number, input: RegisterHikeInput) {
    const expectedReturnAt = new Date(input.expectedReturnAt).toISOString();
    // The hike gets its id only when it is inserted: in the same batch, the new
    // hike is the one with the highest id
    const newHikeId = sql<number>`(SELECT max(${hikesTable.id}) FROM ${hikesTable})`;

    const insertHike = db
      .insert(hikesTable)
      .values({
        userId,
        departureAt: new Date(input.departureAt).toISOString(),
        expectedReturnAt,
        destination: input.destination,
        routeDescription: input.routeDescription,
        intermediatePoints: input.intermediatePoints ?? [],
        emergencyContactPhone: input.emergencyContactPhone ?? null,
        partySize: input.party?.partySize ?? 1,
      })
      .returning();

    const insertJobs = db
      .insert(scheduledNotificationsTable)
      .values(
        buildOverdueNotificationJobs(0, expectedReturnAt).map((job) => ({
          ...job,
          hikeId: newHikeId,
        })),
      )
      .onConflictDoNothing();

    if (input.party?.members.length) {
      const insertMembers = db.insert(hikePartyMembersTable).values(
        input.party.members.map((member) => ({
          ...member,
          hikeId: newHikeId,
        })),
      );
      const [[hike]] = await db.batch([insertHike, insertJobs, insertMembers]);
      return hike;
    }

    const [[hike]] = await db.batch([insertHike, insertJobs]);
    return hike;
  }
  

  /**
   * MH-183: a hiker cannot be on two hikes at the same time.
   * Two hikes overlap when one starts before the other ends.
   * Dates are stored as UTC ISO strings, so comparing them as text is safe.
   * Completed and cancelled hikes no longer reserve a hiker's time.
   */
  static async findOverlappingHike(
    userId: number,
    departureAt: string,
    expectedReturnAt: string,
  ) {
    const from = new Date(departureAt).toISOString();
    const to = new Date(expectedReturnAt).toISOString();
    const [hike] = await db
      .select({ id: hikesTable.id })
      .from(hikesTable)
      .where(
        and(
          eq(hikesTable.userId, userId),
          isNull(hikesTable.completedAt),
          lt(hikesTable.departureAt, to),
          gt(hikesTable.expectedReturnAt, from),
        ),
      )
      .limit(1);
    return hike ?? null;
  }

  static async listMyHikes(userId: number) {
    return db
      .select()
      .from(hikesTable)
      .where(eq(hikesTable.userId, userId))
      .orderBy(desc(hikesTable.departureAt), desc(hikesTable.id));
  }

  /** Staff-only: priority by expected return time, so overdue hikes appear first. */
  static async listStaffHikes(filter?: SQL) {
    const rows = await db
      .select({
        id: hikesTable.id,
        userId: hikesTable.userId,
        departureAt: hikesTable.departureAt,
        expectedReturnAt: hikesTable.expectedReturnAt,
        destination: hikesTable.destination,
        routeDescription: hikesTable.routeDescription,
        intermediatePoints: hikesTable.intermediatePoints,
        emergencyContactPhone: hikesTable.emergencyContactPhone,
        partySize: hikesTable.partySize,
        createdAt: hikesTable.createdAt,
        completedAt: hikesTable.completedAt,
        ...hikerContactProjection,
      })
      .from(hikesTable)
      .innerJoin(usersTable, eq(hikesTable.userId, usersTable.id))
      .where(filter)
      .orderBy(asc(hikesTable.expectedReturnAt), asc(hikesTable.id));

    return rows.map(
      ({ hikerName, hikerSurname, hikerPhoneNumber, ...hike }) => ({
        ...hike,
        hiker: hikerContact({ hikerName, hikerSurname, hikerPhoneNumber }),
      }),
    );
  }

  /** All hikes by default; optional inclusive overlap and actual active-status filters. */
  static async listRegisteredHikes(
    filters: StaffHikeQuery = {},
    now: Date = new Date(),
  ) {
    const conditions: SQL[] = [];
    if (filters.departureAt !== undefined) {
      conditions.push(
        lte(
          hikesTable.departureAt,
          new Date(filters.departureAt).toISOString(),
        ),
      );
    }
    if (filters.expectedReturnAt !== undefined) {
      conditions.push(
        gte(
          hikesTable.expectedReturnAt,
          new Date(filters.expectedReturnAt).toISOString(),
        ),
      );
    }
    if (filters.status === "active") {
      conditions.push(
        lte(hikesTable.departureAt, now.toISOString()),
        isNull(hikesTable.completedAt),
      );
    }
    return HikeRepository.listStaffHikes(and(...conditions));
  }
}
