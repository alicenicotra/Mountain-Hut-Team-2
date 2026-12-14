import type { FastifyRequest } from "fastify";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("#src/waiting-list/waiting-list-service", async () => {
  const { AppError } = await import("#src/shared/errors");
  return {
    joinWaitingList: vi.fn(),
    withdrawWaitingList: vi.fn(),
    WaitingListError: class extends AppError<400 | 403 | 404 | 409> {},
  };
});

import { waitingListRoutes } from "#src/waiting-list/waiting-list-routes";
import { joinWaitingList, withdrawWaitingList, WaitingListError } from "#src/waiting-list/waiting-list-service";

const join = vi.mocked(joinWaitingList);
const withdraw = vi.mocked(withdrawWaitingList);
let app: ReturnType<typeof Fastify>;

beforeEach(async () => {
  vi.resetAllMocks();
  app = Fastify({ logger: false });
  app.addHook("preHandler", async (request: FastifyRequest) => {
    const role = request.headers["x-test-role"];
    if (role === "HIKER" || role === "EMPLOYEE") {
      request.user = { id: 7, type: role, name: "Test", surname: "Hiker", email: "test@example.com" } as NonNullable<typeof request.user>;
    }
  });
  await app.register(waitingListRoutes, { prefix: "/api/v1" });
});
afterEach(async () => { await app.close(); });

const url = "/api/v1/waiting-list";
const hiker = { "x-test-role": "HIKER" };
const body = { slotId: 5, partySize: 3 };

describe("waiting-list HTTP contract", () => {
  it.each([undefined, "EMPLOYEE"])("rejects join without hiker role (%s)", async (role) => {
    const response = await app.inject({ method: "POST", url, payload: body, headers: role ? { "x-test-role": role } : {} });
    expect(response.statusCode).toBe(role ? 403 : 401);
    expect(join).not.toHaveBeenCalled();
  });

  it.each([{ ...body, partySize: 0 }, { ...body, slotId: -1 }, { ...body, userId: 99 }, { ...body, allergenIds: [-1] }])("rejects invalid join body %j", async (payload) => {
    const response = await app.inject({ method: "POST", url, payload, headers: hiker });
    expect(response.statusCode).toBe(400);
    expect(join).not.toHaveBeenCalled();
  });

  it("joins using authenticated identity and forwards requirements", async () => {
    const entry: Awaited<ReturnType<typeof joinWaitingList>> = {
      id: 1, userId: 7, slotId: 5, partySize: 3, description: "Vegan", allergenIds: [2],
      createdAt: "2026-12-14T12:00:00.000Z", status: "WAITING", offerExpiresAt: null, allocation: [],
    };
    join.mockResolvedValue(entry);
    const response = await app.inject({ method: "POST", url, headers: hiker, payload: { ...body, requirements: "Vegan", allergenIds: [2] } });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual(entry);
    expect(join).toHaveBeenCalledWith({ ...body, userId: 7, description: "Vegan", allergenIds: [2] });
  });

  it("maps domain errors and unexpected errors", async () => {
    join.mockRejectedValueOnce(new WaitingListError(409, "Already queued")).mockRejectedValueOnce(new Error("DB error"));
    const request = { method: "POST" as const, url, headers: hiker, payload: body };
    const conflict = await app.inject(request);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toEqual({ error: "Already queued" });
    expect((await app.inject(request)).statusCode).toBe(500);
  });

  it.each([undefined, "EMPLOYEE"])("rejects withdrawal without hiker role (%s)", async (role) => {
    const response = await app.inject({ method: "DELETE", url: `${url}/1`, headers: role ? { "x-test-role": role } : {} });
    expect(response.statusCode).toBe(role ? 403 : 401);
    expect(withdraw).not.toHaveBeenCalled();
  });

  it.each(["0", "abc", "1.5", "9007199254740992"])("rejects malformed entry ID %s", async (id) => {
    const response = await app.inject({ method: "DELETE", url: `${url}/${id}`, headers: hiker });
    expect(response.statusCode).toBe(400);
    expect(withdraw).not.toHaveBeenCalled();
  });

  it("withdraws only on behalf of the authenticated hiker", async () => {
    withdraw.mockResolvedValue({ id: 1, status: "WITHDRAWN" });
    const response = await app.inject({ method: "DELETE", url: `${url}/1`, headers: hiker });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: 1, status: "WITHDRAWN" });
    expect(withdraw).toHaveBeenCalledWith(7, 1);
  });

  it("does not reveal a different hiker's request", async () => {
    withdraw.mockRejectedValue(new WaitingListError(404, "Waiting list request not found"));
    const response = await app.inject({ method: "DELETE", url: `${url}/1`, headers: hiker });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Waiting list request not found" });
  });
});
