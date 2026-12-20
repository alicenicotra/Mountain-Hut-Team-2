import { z } from "zod";
import { errorSchema } from "#src/shared/schemas";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { StatusCodes } from "http-status-codes";

import { DishError, DishRepository } from "#src/menus/dishes/dish-repository";
import { requireStaff } from "#src/shared/hooks/require-role";

import { dishSchema, createDishSchema } from "./dish-schema.ts";
export { dishSchema, createDishSchema } from "./dish-schema.ts";

export const dishRoutes: FastifyPluginAsync = async (server) => {
  const typed = server.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/",
    {
      schema: {
        tags: ["Dishes"],
        summary: "Get all dishes",
        operationId: "getDishes",
        response: {
          [StatusCodes.OK]: z
            .array(dishSchema)
            .describe("A list of all dishes"),
        },
      },
    },
    async (_request, reply) => {
      const dishes = await DishRepository.getDishes();
      return reply.status(StatusCodes.OK).send(dishes);
    },
  );

  typed.post(
    "/",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Dishes"],
        summary: "Define a new dish with optional allergens",
        operationId: "createDish",
        body: createDishSchema,
        response: {
          [StatusCodes.CREATED]: dishSchema,
          [StatusCodes.BAD_REQUEST]: errorSchema,
          [StatusCodes.CONFLICT]: errorSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const dish = await DishRepository.createDish({
          ...request.body, description: request.body.description ?? null,
          allergenIds: request.body.allergenIds ?? [],
        });
        return reply.status(StatusCodes.CREATED).send(dish);
      } catch (error) {
        if (error instanceof DishError) {
          return reply.status(error.statusCode).send({ error: error.message });
        }
        throw error;
      }
    },
  );
};
