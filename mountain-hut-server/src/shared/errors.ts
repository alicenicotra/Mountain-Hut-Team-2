import type { FastifyReply, FastifyRequest } from "fastify";

export class AppError<Status extends number = number> extends Error {
  readonly statusCode: Status;

  constructor(statusCode: Status, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.name = new.target.name;
  }
}

export function sendRouteError(
  request: FastifyRequest, reply: FastifyReply, error: unknown,
  expected: abstract new (...args: never[]) => AppError,
) {
  if (error instanceof expected) {
    return reply.status(error.statusCode).send({ error: error.message });
  }
  request.log.error(error);
  return reply.status(500).send({ error: "Internal server error" });
}

export function sendValidationError(reply: FastifyReply, message: string, issues: readonly unknown[]) {
  return reply.status(400).send({ error: message, details: issues });
}
