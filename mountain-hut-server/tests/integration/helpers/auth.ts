import type { FastifyInstance } from "fastify";
import { expect } from "vitest";

export async function loginAndGetCookie(
  app: FastifyInstance,
  email: string,
  password: string,
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, password },
  });
  expect(res.statusCode).toBe(200);

  const header = res.headers["set-cookie"];
  const cookie = (Array.isArray(header) ? header : [header])
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.split(";")[0])
    .join("; ");
  expect(cookie).not.toBe("");
  return cookie;
}
