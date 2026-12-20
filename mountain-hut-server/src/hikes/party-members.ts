import { and, asc, eq } from "drizzle-orm";
import { db } from "../db/database.ts";
import { hikesTable, hikePartyMembersTable } from "../db/schema.ts";
import type { HikePartyInput } from "./party-validation.ts";

type PartyMemberRow = typeof hikePartyMembersTable.$inferSelect;

export interface HikeParty {
  partySize: number;
  members: PartyMemberRow[];
}

// The owner counts as one person and is already represented by usersTable.
function partyResponse(partySize: number, members: PartyMemberRow[]): HikeParty {
  return { partySize, members };
}

export type ReplaceHikePartyResult =
  | { status: "replaced"; party: HikeParty }
  // Missing, or owned by another hiker: the route answers 404 in both cases
  | { status: "not-found" }
  // MH-23: the party can only change until the hike starts
  | { status: "closed" };

/** Staff may read any hike; a hiker may read only their own. */
export async function listHikeParty(hikeId: number, ownerId?: number) {
  const [hike] = await db.select({ id: hikesTable.id, partySize: hikesTable.partySize }).from(hikesTable).where(
    ownerId === undefined ? eq(hikesTable.id, hikeId)
      : and(eq(hikesTable.id, hikeId), eq(hikesTable.userId, ownerId)),
  );
  if (!hike) return null;
  const members = await db.select().from(hikePartyMembersTable)
    .where(eq(hikePartyMembersTable.hikeId, hikeId))
    .orderBy(asc(hikePartyMembersTable.id));
  return partyResponse(hike.partySize, members);
}

/** Replace the complete list atomically; ownership is checked inside the transaction. */
export async function replaceHikeParty(
  hikeId: number,
  ownerId: number,
  party: HikePartyInput,
  now: Date = new Date(),
): Promise<ReplaceHikePartyResult> {
  return db.transaction(async (tx) => {
    const [hike] = await tx.select({
      id: hikesTable.id,
      departureAt: hikesTable.departureAt,
      completedAt: hikesTable.completedAt,
    }).from(hikesTable).where(
      and(eq(hikesTable.id, hikeId), eq(hikesTable.userId, ownerId)),
    );
    if (!hike) return { status: "not-found" };
    // Both are UTC ISO 8601 instants, so comparing the strings compares the times
    if (hike.completedAt !== null || hike.departureAt <= now.toISOString()) {
      return { status: "closed" };
    }
    await tx.update(hikesTable).set({ partySize: party.partySize }).where(eq(hikesTable.id, hikeId));
    await tx.delete(hikePartyMembersTable).where(eq(hikePartyMembersTable.hikeId, hikeId));
    const members = party.members.length === 0 ? [] : await tx.insert(hikePartyMembersTable)
      .values(party.members.map((member) => ({ ...member, hikeId }))).returning();
    return { status: "replaced", party: partyResponse(party.partySize, members) };
  });
}
