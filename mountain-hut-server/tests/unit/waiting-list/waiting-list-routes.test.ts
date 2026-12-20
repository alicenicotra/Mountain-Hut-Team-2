import type { FastifyRequest } from "fastify";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailSender } from "#src/notifications/sender";
vi.mock("#src/waiting-list/waiting-list-service", async () => {
  const { AppError } = await import("#src/shared/errors");
  return {
    acceptWaitingListOffer: vi.fn(),
    declineWaitingListOffer: vi.fn(),
    joinWaitingList: vi.fn(),
    listMyWaitingList: vi.fn(),
    withdrawWaitingList: vi.fn(),
    WaitingListError: class extends AppError<400 | 403 | 404 | 409> {},
  };
});

import { waitingListRoutes } from "#src/waiting-list/waiting-list-routes";
import {
  acceptWaitingListOffer,
  declineWaitingListOffer,
  joinWaitingList,
  listMyWaitingList,
  withdrawWaitingList,
  WaitingListError,
} from "#src/waiting-list/waiting-list-service";

const accept = vi.mocked(acceptWaitingListOffer);
const decline = vi.mocked(declineWaitingListOffer);
const join = vi.mocked(joinWaitingList);
const list = vi.mocked(listMyWaitingList);
const withdraw = vi.mocked(withdrawWaitingList);
const emailSender: EmailSender = {
  send: vi.fn().mockResolvedValue(undefined),
};
let app: ReturnType<typeof Fastify>;

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(emailSender.send).mockResolvedValue(undefined);
  app = Fastify({ logger: false });
  app.addHook("preHandler", async (request: FastifyRequest) => {
    const role = request.headers["x-test-role"];
    if (role === "HIKER" || role === "EMPLOYEE") {
      request.user = {
        id: 7,
        type: role,
        name: "Test",
        surname: "Hiker",
        email: "test@example.com",
      } as NonNullable<typeof request.user>;
    }
  });
  await app.register(waitingListRoutes, { prefix: "/api/v1", emailSender });
});
afterEach(async () => {
  await app.close();
});

const url = "/api/v1/waiting-list";
const hiker = { "x-test-role": "HIKER" };
const body = { slotId: 5, partySize: 3 };

describe("waiting-list HTTP contract", () => {
  it.each([undefined, "EMPLOYEE"])(
    "rejects listing without hiker role (%s)",
    async (role) => {
      const response = await app.inject({
        method: "GET",
        url: `${url}/mine`,
        headers: role ? { "x-test-role": role } : {},
      });
      expect(response.statusCode).toBe(role ? 403 : 401);
      expect(list).not.toHaveBeenCalled();
    },
  );

  it("lists requests using the authenticated hiker ID", async () => {
    const entry = {
      id: 1,
      slotId: 5,
      partySize: 3,
      description: null,
      date: "2099-01-02",
      from: "12:00",
      to: "13:00",
      allergens: [],
      status: "OFFERED" as const,
      offerExpiresAt: "2099-01-02T10:00:00.000Z",
      createdAt: "2099-01-01T12:00:00.000Z",
    };
    list.mockResolvedValue([entry]);
    const response = await app.inject({
      method: "GET",
      url: `${url}/mine`,
      headers: hiker,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([entry]);
    expect(list).toHaveBeenCalledWith(7);
  });

  it("returns an empty list when no requests exist", async () => {
    list.mockResolvedValue([]);
    const response = await app.inject({
      method: "GET",
      url: `${url}/mine`,
      headers: hiker,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([]);
  });

  it("handles listing failures", async () => {
    list.mockRejectedValue(new Error("DB error"));
    const response = await app.inject({
      method: "GET",
      url: `${url}/mine`,
      headers: hiker,
    });
    expect(response.statusCode).toBe(500);
  });

  it.each([undefined, "EMPLOYEE"])(
    "rejects join without hiker role (%s)",
    async (role) => {
      const response = await app.inject({
        method: "POST",
        url,
        payload: body,
        headers: role ? { "x-test-role": role } : {},
      });
      expect(response.statusCode).toBe(role ? 403 : 401);
      expect(join).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ...body, partySize: 0 },
    { ...body, slotId: -1 },
    { ...body, userId: 99 },
    { ...body, allergenIds: [-1] },
  ])("rejects invalid join body %j", async (payload) => {
    const response = await app.inject({
      method: "POST",
      url,
      payload,
      headers: hiker,
    });
    expect(response.statusCode).toBe(400);
    expect(join).not.toHaveBeenCalled();
  });

  it("joins using authenticated identity and forwards requirements", async () => {
    const entry: Awaited<ReturnType<typeof joinWaitingList>> = {
      id: 1,
      slotId: 5,
      partySize: 3,
      description: "Vegan",
      date: "2099-01-02",
      from: "12:00",
      to: "13:00",
      allergens: [{ id: 2, name: "Milk" }],
      createdAt: "2026-12-14T12:00:00.000Z",
      status: "WAITING",
      offerExpiresAt: null,
    };
    join.mockResolvedValue(entry);
    const response = await app.inject({
      method: "POST",
      url,
      headers: hiker,
      payload: { ...body, requirements: "Vegan", allergenIds: [2] },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual(entry);
    expect(join).toHaveBeenCalledWith({
      ...body,
      userId: 7,
      description: "Vegan",
      allergenIds: [2],
    });
  });

  it("maps domain errors and unexpected errors", async () => {
    join
      .mockRejectedValueOnce(new WaitingListError(409, "Already queued"))
      .mockRejectedValueOnce(new Error("DB error"));
    const request = {
      method: "POST" as const,
      url,
      headers: hiker,
      payload: body,
    };
    const conflict = await app.inject(request);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toEqual({ error: "Already queued" });
    expect((await app.inject(request)).statusCode).toBe(500);
  });

  it.each([undefined, "EMPLOYEE"])(
    "rejects withdrawal without hiker role (%s)",
    async (role) => {
      const response = await app.inject({
        method: "DELETE",
        url: `${url}/1`,
        headers: role ? { "x-test-role": role } : {},
      });
      expect(response.statusCode).toBe(role ? 403 : 401);
      expect(withdraw).not.toHaveBeenCalled();
    },
  );

  it.each(["0", "abc", "1.5", "9007199254740992"])(
    "rejects malformed entry ID %s",
    async (id) => {
      const response = await app.inject({
        method: "DELETE",
        url: `${url}/${id}`,
        headers: hiker,
      });
      expect(response.statusCode).toBe(400);
      expect(withdraw).not.toHaveBeenCalled();
    },
  );

  it("withdraws only on behalf of the authenticated hiker", async () => {
    withdraw.mockResolvedValue({ id: 1, status: "WITHDRAWN" });
    const response = await app.inject({
      method: "DELETE",
      url: `${url}/1`,
      headers: hiker,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: 1, status: "WITHDRAWN" });
    expect(withdraw).toHaveBeenCalledWith(7, 1);
  });

  it("does not reveal a different hiker's request", async () => {
    withdraw.mockRejectedValue(
      new WaitingListError(404, "Waiting list request not found"),
    );
    const response = await app.inject({
      method: "DELETE",
      url: `${url}/1`,
      headers: hiker,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: "Waiting list request not found",
    });
  });

  it.each(["accept", "decline"])(
    "requires a hiker to %s an offer",
    async (action) => {
      const response = await app.inject({
        method: "POST",
        url: `${url}/1/${action}`,
        headers: { "x-test-role": "EMPLOYEE" },
      });
      expect(response.statusCode).toBe(403);
      expect(accept).not.toHaveBeenCalled();
      expect(decline).not.toHaveBeenCalled();
    },
  );

  it.each(["accept", "decline"])(
    "rejects malformed IDs for %s",
    async (action) => {
      const response = await app.inject({
        method: "POST",
        url: `${url}/9007199254740992/${action}`,
        headers: hiker,
      });
      expect(response.statusCode).toBe(400);
      expect(accept).not.toHaveBeenCalled();
      expect(decline).not.toHaveBeenCalled();
    },
  );

  it("accepts and declines offers for the authenticated hiker", async () => {
    accept.mockResolvedValue({
      status: "PLACED",
      userId: 7,
      slotId: 5,
      date: "2099-01-02",
      from: "12:00",
      to: "13:00",
      partySize: 3,
      description: null,
      allergenIds: [],
      allergens: [],
      reservations: [{ reservationId: 11, tableId: 2, seats: 3 }],
    });
    decline.mockResolvedValue({ id: 1, status: "DECLINED" });

    const accepted = await app.inject({
      method: "POST",
      url: `${url}/11/accept`,
      headers: hiker,
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({ status: "PLACED", userId: 7 });
    expect(accept).toHaveBeenCalledWith(7, 11);
    expect(emailSender.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "test@example.com",
        subject: "Booking confirmation MH-11",
        text: expect.stringContaining("Party Size: 3"),
      }),
    );

    const declined = await app.inject({
      method: "POST",
      url: `${url}/1/decline`,
      headers: hiker,
    });
    expect(declined.statusCode).toBe(200);
    expect(declined.json()).toEqual({ id: 1, status: "DECLINED" });
    expect(decline).toHaveBeenCalledWith(7, 1);
  });

  it("returns offer conflicts from the service", async () => {
    accept.mockRejectedValue(
      new WaitingListError(409, "Waiting list offer has expired"),
    );
    const response = await app.inject({
      method: "POST",
      url: `${url}/1/accept`,
      headers: hiker,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: "Waiting list offer has expired",
    });
  });
});
