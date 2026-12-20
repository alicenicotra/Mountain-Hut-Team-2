import Fastify, { type FastifyRequest } from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#src/hikes/hike-repository", () => ({
  HikeRepository: {
    registerHike: vi.fn(),
    listMyHikes: vi.fn(),
    listRegisteredHikes: vi.fn(),
  },
}));

import { HikeRepository } from "#src/hikes/hike-repository";
import { hikeRoutes } from "#src/hikes/hike-routes";
import { errorHandlerPlugin } from "#src/shared/plugins/error-handler";

let app: ReturnType<typeof Fastify>;
const endpoint = "/hikes?status=active";

beforeEach(async () => {
  vi.resetAllMocks();
  app = Fastify({ logger: false });
  app.setValidatorCompiler(validatorCompiler);
  // The overdue notification routes (MH-204) declare their responses
  app.setSerializerCompiler(serializerCompiler);
  app.register(errorHandlerPlugin);
  // Isolate route authorization from session/database infrastructure.
  app.addHook("preHandler", async (request: FastifyRequest) => {
    const role = request.headers["x-test-role"];
    if (typeof role === "string") {
      request.user = { id: 1, type: role } as NonNullable<typeof request.user>;
    }
  });
  await app.register(hikeRoutes, { prefix: "/hikes" });
  await app.ready();
});

afterEach(async () => await app.close());

describe("MH-213 unified staff hikes route", () => {
  it("returns all hikes when no filters are specified", async () => {
    vi.mocked(HikeRepository.listRegisteredHikes).mockResolvedValueOnce([]);
    const response = await app.inject({
      method: "GET",
      url: "/hikes",
      headers: { "x-test-role": "EMPLOYEE" },
    });
    expect(response.statusCode).toBe(200);
    expect(HikeRepository.listRegisteredHikes).toHaveBeenCalledWith({});
  });

  it("passes both temporal bounds to the repository", async () => {
    const filters = {
      departureAt: "2030-06-15T16:00:00+02:00",
      expectedReturnAt: "2030-06-15T08:00:00Z",
    };
    vi.mocked(HikeRepository.listRegisteredHikes).mockResolvedValueOnce([]);
    const response = await app.inject({
      method: "GET",
      url: `/hikes?${new URLSearchParams(filters)}`,
      headers: { "x-test-role": "EMPLOYEE" },
    });
    expect(response.statusCode).toBe(200);
    expect(HikeRepository.listRegisteredHikes).toHaveBeenCalledWith(filters);
  });

  it.each([
    "departureAt=invalid",
    "expectedReturnAt=2030-06-15",
    "status=unknown",
  ])("rejects invalid filters: %s", async (query) => {
    const response = await app.inject({
      method: "GET",
      url: `/hikes?${query}`,
      headers: { "x-test-role": "EMPLOYEE" },
    });
    expect(response.statusCode).toBe(400);
    expect(HikeRepository.listRegisteredHikes).not.toHaveBeenCalled();
  });

  it("removes the old active endpoint", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/hikes/active",
      headers: { "x-test-role": "EMPLOYEE" },
    });
    expect(response.statusCode).toBe(404);
  });

  it.each(["EMPLOYEE", "WARDEN"])("allows %s", async (role) => {
    vi.mocked(HikeRepository.listRegisteredHikes).mockResolvedValueOnce([]);
    const response = await app.inject({
      method: "GET",
      url: endpoint,
      headers: { "x-test-role": role },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([]);
    expect(HikeRepository.listRegisteredHikes).toHaveBeenCalledWith({
      status: "active",
    });
  });

  it("rejects unauthenticated callers", async () => {
    const response = await app.inject({ method: "GET", url: endpoint });
    expect(response.statusCode).toBe(401);
    expect(HikeRepository.listRegisteredHikes).not.toHaveBeenCalled();
  });

  it.each(["HIKER", "TEMPORARY", "THROWAWAY"])("rejects %s", async (role) => {
    const response = await app.inject({
      method: "GET",
      url: endpoint,
      headers: { "x-test-role": role },
    });
    expect(response.statusCode).toBe(403);
    expect(HikeRepository.listRegisteredHikes).not.toHaveBeenCalled();
  });

  it("returns a generic server error when the query fails", async () => {
    vi.mocked(HikeRepository.listRegisteredHikes).mockRejectedValueOnce(
      new Error("database failed"),
    );
    const response = await app.inject({
      method: "GET",
      url: endpoint,
      headers: { "x-test-role": "EMPLOYEE" },
    });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: "Internal Server Error" });
  });
});
