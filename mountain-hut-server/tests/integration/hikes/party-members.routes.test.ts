import Fastify, { type FastifyRequest } from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#src/hikes/hike-repository", () => ({
  HikeRepository: {
    registerHike: vi.fn(),
    findOverlappingHike: vi.fn(),
    listMyHikes: vi.fn(),
    listStaffHikes: vi.fn(),
    listRegisteredHikes: vi.fn(),
  },
}));
vi.mock("#src/hikes/party-members", () => ({
  listHikeParty: vi.fn(),
  replaceHikeParty: vi.fn(),
}));

import { hikeRoutes } from "#src/hikes/hike-routes";
import { listHikeParty, replaceHikeParty } from "#src/hikes/party-members";
import { errorHandlerPlugin } from "#src/shared/plugins/error-handler";
import { StatusCodes } from "http-status-codes";

const url = "/hikes/12/party-members";
const input = { partySize: 2, members: [{ name: "Anna" }] };
const party = {
  partySize: 2,
  members: [
    { id: 1, hikeId: 12, name: "Anna", surname: null, phoneNumber: null },
  ],
};
let app: ReturnType<typeof Fastify>;

beforeEach(async () => {
  vi.resetAllMocks();
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook("preHandler", async (request: FastifyRequest) => {
    const role = request.headers["x-test-role"];
    if (typeof role === "string") {
      request.user = { id: 7, type: role } as FastifyRequest["user"];
    }
  });

  app.register(errorHandlerPlugin);
  await app.register(hikeRoutes, { prefix: "/hikes" });
  await app.ready();
});
afterEach(async () => {
  await app.close();
});
const headers = (role: string) => ({ "x-test-role": role });

describe("MH-221 party member routes", () => {
  it("returns 401 to guests", async () => {
    const get = await app.inject({ method: "GET", url });
    expect(get.statusCode).toBe(StatusCodes.UNAUTHORIZED);
    expect(get.json()).toEqual({ error: "Authentication required" });

    const put = await app.inject({
      method: "PUT",
      url,
      payload: input,
    });
    expect(put.statusCode).toBe(StatusCodes.UNAUTHORIZED);
    expect(put.json()).toEqual({ error: "Authentication required" });
  });

  it.each(["TEMPORARY", "THROWAWAY"])("rejects role %s", async (role) => {
    const get = await app.inject({
      method: "GET",
      url,
      headers: headers(role),
    });
    expect(get.statusCode).toBe(StatusCodes.FORBIDDEN);
    expect(get.json()).toEqual({ error: "Insufficient permissions" });

    const put = await app.inject({
      method: "PUT",
      url,
      headers: headers(role),
      payload: input,
    });
    expect(put.statusCode).toBe(StatusCodes.FORBIDDEN);
    expect(put.json()).toEqual({ error: "Insufficient permissions" });
  });

  it("passes the authenticated owner id on reads and updates", async () => {
    vi.mocked(listHikeParty).mockResolvedValue(party);
    vi.mocked(replaceHikeParty).mockResolvedValue({ status: "replaced", party });
    const get = await app.inject({
      method: "GET",
      url,
      headers: headers("HIKER"),
    });
    expect(get.statusCode).toBe(StatusCodes.OK);
    expect(get.json()).toEqual(party);
    expect(listHikeParty).toHaveBeenCalledWith(12, 7);
    const put = await app.inject({
      method: "PUT",
      url,
      headers: headers("HIKER"),
      payload: input,
    });
    expect(put.statusCode).toBe(StatusCodes.OK);
    expect(replaceHikeParty).toHaveBeenCalledWith(12, 7, input);
  });

  it.each(["EMPLOYEE", "WARDEN"])(
    "allows %s to read but not write",
    async (role) => {
      vi.mocked(listHikeParty).mockResolvedValue(party);
      expect(
        (await app.inject({ method: "GET", url, headers: headers(role) }))
          .statusCode,
      ).toBe(StatusCodes.OK);
      expect(listHikeParty).toHaveBeenCalledWith(12, undefined);
      expect(
        (
          await app.inject({
            method: "PUT",
            url,
            headers: headers(role),
            payload: input,
          })
        ).statusCode,
      ).toBe(StatusCodes.FORBIDDEN);
      expect(replaceHikeParty).not.toHaveBeenCalled();
    },
  );

  it("returns 404 for an unavailable or nonowned hike", async () => {
    vi.mocked(listHikeParty).mockResolvedValue(null);
    vi.mocked(replaceHikeParty).mockResolvedValue({ status: "not-found" });

    const get = await app.inject({
      method: "GET",
      url,
      headers: headers("HIKER"),
    });
    expect(get.statusCode).toBe(StatusCodes.NOT_FOUND);
    expect(get.json()).toEqual({ error: "Hike not found" });

    const put = await app.inject({
      method: "PUT",
      url,
      headers: headers("HIKER"),
      payload: input,
    });
    expect(put.statusCode).toBe(StatusCodes.NOT_FOUND);
    expect(put.json()).toEqual({ error: "Hike not found" });
  });

  it("rejects invalid ids", async () => {
    const get = await app.inject({
      method: "GET",
      url: "/hikes/0/party-members",
      headers: headers("HIKER"),
    });
    expect(get.statusCode).toBe(StatusCodes.BAD_REQUEST);
    expect(get.json()).toEqual({
      error: "Too small: expected number to be >0",
    });

    const put = await app.inject({
      method: "PUT",
      url: "/hikes/0/party-members",
      headers: headers("HIKER"),
    });
    expect(put.statusCode).toBe(StatusCodes.BAD_REQUEST);
    expect(put.json()).toEqual({
      error: "Too small: expected number to be >0",
    });
  });

  it("rejects too many members before calling services", async () => {
    const put = await app.inject({
      method: "PUT",
      url,
      headers: headers("HIKER"),
      payload: { partySize: 1, members: [{ name: "Anna" }] },
    });
    expect(put.statusCode).toBe(StatusCodes.BAD_REQUEST);
    expect(listHikeParty).not.toHaveBeenCalled();
    expect(replaceHikeParty).not.toHaveBeenCalled();
  });

  it("rejects incorrect body", async () => {
    const put = await app.inject({
      method: "PUT",
      url,
      headers: headers("HIKER"),
      payload: { partySize: -1, members: [{ name: "Anna" }] },
    });
    expect(put.statusCode).toBe(StatusCodes.BAD_REQUEST);
    expect(listHikeParty).not.toHaveBeenCalled();
    expect(replaceHikeParty).not.toHaveBeenCalled();
  });

  it.each([{ members: [] }, { members: [{ name: "Anna" }] }])(
    "accepts optional details (%j)",
    async ({ members }) => {
      const payload = { partySize: 4, members };
      const result = {
        partySize: 4,
        members: members.map((member, index) => ({
          id: index + 1,
          hikeId: 12,
          name: member.name,
          surname: null,
          phoneNumber: null,
        })),
      };
      vi.mocked(replaceHikeParty).mockResolvedValue({ status: "replaced", party: result });
      const response = await app.inject({
        method: "PUT",
        url,
        headers: headers("HIKER"),
        payload,
      });
      expect(response.statusCode).toBe(StatusCodes.OK);
      expect(response.json()).toEqual(result);
      expect(replaceHikeParty).toHaveBeenCalledWith(12, 7, payload);
    },
  );

  it("returns 409 once the hike has started (MH-23)", async () => {
    vi.mocked(replaceHikeParty).mockResolvedValue({ status: "closed" });

    const put = await app.inject({
      method: "PUT",
      url,
      headers: headers("HIKER"),
      payload: input,
    });

    expect(put.statusCode).toBe(StatusCodes.CONFLICT);
    expect(put.json()).toEqual({
      error: "The party can no longer be changed for this hike",
    });
  });

  it("handles service errors", async () => {
    vi.mocked(listHikeParty).mockRejectedValue(new Error("DB error"));
    vi.mocked(replaceHikeParty).mockRejectedValue(new Error("DB error"));
    expect(
      (await app.inject({ method: "GET", url, headers: headers("HIKER") }))
        .statusCode,
    ).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
    expect(
      (
        await app.inject({
          method: "PUT",
          url,
          headers: headers("HIKER"),
          payload: input,
        })
      ).statusCode,
    ).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
  });
});
