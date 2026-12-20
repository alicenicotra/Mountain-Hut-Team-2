import { findAccountConflict } from "#src/users/account-conflicts";
import { createPasswordResetUrl } from "#src/auth/password-reset-url";
import { errorSchema } from "#src/shared/schemas";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";
import argon2 from "argon2";
import { randomInt } from "node:crypto";

import { UserRepository, type User } from "./user-repository.ts";
import {
  getUserQuerySchema,
  userResponseSchema,
  userCreationSchema,
} from "./user-schema.ts";
import { renderTemporaryAccountEmail } from "../notifications/utils.ts";
import { emailSender } from "../notifications/sender.ts";
import { requireStaff } from "#src/shared/hooks/require-role";

export const userRoutes: FastifyPluginAsync = async (server) => {
  const typed = server.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Users"],
        summary: "Search users",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Searches users by name/surname, email, or phone number (whole values). " +
          "With `q`, searches while typing: every word must start the name, surname or email (case-insensitive), " +
          "or the digits must be part of the phone number. At most 20 users, sorted by surname and name.",
        querystring: getUserQuerySchema,
        response: {
          [StatusCodes.OK]: z.array(userResponseSchema),
          [StatusCodes.UNAUTHORIZED]: errorSchema,
          [StatusCodes.FORBIDDEN]: errorSchema,
          [StatusCodes.NOT_FOUND]: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const { q, email, name, surname, phoneNumber } = request.query;

      let users: User[] | null = null;
      if (q) {
        users = await UserRepository.searchUsers(q);
      } else if (name || surname) {
        users = await UserRepository.getUsersByName(name, surname);
      } else if (email) {
        const user = await UserRepository.getUserByEmail(email);
        users = user ? [user] : null;
      } else if (phoneNumber) {
        const user = await UserRepository.getUserByPhoneNumber(phoneNumber);
        users = user ? [user] : null;
      }

      if (!users || users.length === 0) {
        return reply
          .code(StatusCodes.NOT_FOUND)
          .send({ error: "User Not Found" });
      }

      return reply
        .code(StatusCodes.OK)
        .send(users.map((rawUser) => userResponseSchema.parse(rawUser)));
    },
  );

  typed.post(
    "/",
    {
      preHandler: requireStaff,
      schema: {
        tags: ["Users"],
        summary: "Create a new user account",
        description:
          "Roles: `EMPLOYEE`, `WARDEN`. Creates a new user account.",
        body: userCreationSchema,
        response: {
          [StatusCodes.CREATED]: userResponseSchema,
          [StatusCodes.CONFLICT]: errorSchema,
          [StatusCodes.FORBIDDEN]: errorSchema,
        },
      },
    },
    async (request, reply) => {
      const { body } = request;

      if (
        request.user &&
        request.user.type === "EMPLOYEE" &&
        body.type === "WARDEN"
      ) {
        return reply
          .code(StatusCodes.FORBIDDEN)
          .send({ error: "Employees cannot create new WARDEN accounts." });
      }

      if (body.type === "THROWAWAY") {
        const conflict = await findAccountConflict(null, body.phoneNumber || null);
        if (conflict) return reply.code(StatusCodes.CONFLICT).send({ error: conflict });

        const newUser = await UserRepository.saveUser({
          email: null,
          passwordHash: null,
          name: body.name,
          surname: null,
          phoneNumber: body.phoneNumber ?? null,
          type: body.type,
          notes: body.notes ?? null,
          emergencyContact: body.emergencyContact ?? null,
        });

        return reply
          .code(StatusCodes.CREATED)
          .send(userResponseSchema.parse(newUser));
      }

      const conflict = await findAccountConflict(body.email, body.phoneNumber);
      if (conflict) return reply.code(StatusCodes.CONFLICT).send({ error: conflict });

      const rawPassword =
        body.type === "TEMPORARY"
          ? `${body.name}${body.surname ?? ""}${randomInt(100, 1000)}`
          : body.password;
      const passwordHash = await argon2.hash(rawPassword);

      const newUser = await UserRepository.saveUser({
        email: body.email,
        passwordHash,
        name: body.name,
        surname: body.surname,
        phoneNumber: body.phoneNumber,
        type: body.type,
        notes: body.notes ?? null,
        emergencyContact: body.emergencyContact ?? null,
      });

      // send mail with randomly generated password to temporary users
      if (body.type === "TEMPORARY" && newUser.email && rawPassword) {
        const resetUrl = await createPasswordResetUrl(newUser.id);
        const { text, html } = renderTemporaryAccountEmail(
          newUser.name,
          rawPassword,
          resetUrl,
        );

        try {
          await emailSender.send({
            to: newUser.email,
            subject: "Mountain Hut — Your temporary password and setup link",
            text,
            html,
          });
        } catch (err) {
          server.log.error({ err }, "Failed to send temporary account email");
        }
      }

      return reply.code(StatusCodes.CREATED).send(
        userResponseSchema.parse({
          ...newUser,
          ...(rawPassword ? { temporaryPassword: rawPassword } : {}),
        }),
      );
    },
  );
};