import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { StatusCodes } from "http-status-codes";
import z from "zod";

import { requireStaff } from "#src/shared/hooks/require-role";
import { errorSchema } from "#src/shared/schemas";

import { TableRepository } from "#src/slots/tables/table-repository";
import { createTableSchema, tableSchema } from "#src/slots/tables/table-schema";

export const tableRoutes: FastifyPluginAsync = async (server) => {
  const typed = server.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/",
    {
      schema: {
        tags: ["Tables"],
        summary: "List all tables",
        response: { [StatusCodes.OK]: z.array(tableSchema) },
      },
    },
    async () => TableRepository.listTables(),
  );

  typed.post(
    "/",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Tables"],
        summary: "Create a table",
        description: "Roles: `EMPLOYEE`, `WARDEN`.",
        body: createTableSchema,
        response: {
          [StatusCodes.CREATED]: tableSchema,
          [StatusCodes.CONFLICT]: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const table = await TableRepository.createTable(request.body);
      return reply.status(StatusCodes.CREATED).send(table);
    },
  );
};
