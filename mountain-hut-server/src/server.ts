import Fastify, { type FastifyServerOptions } from "fastify";
import secureSession from "@fastify/secure-session";
import fastifyJwt from "@fastify/jwt";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";

import { UserRepository } from "#src/users/user-repository";
import { allergenRoutes } from "#src/menus/allergens/allergen-routes";
import { authRoutes } from "#src/auth/auth-routes";
import { availabilityRoutes } from "#src/booking/routes/availability-routes";
import { bookingRoutes } from "#src/booking/routes/booking-routes";
import { cancelBookingRoutes } from "#src/booking/routes/cancel-booking-routes";
import { changeBookingRoutes } from "#src/booking/routes/change-booking-routes";
import { reservationNotificationRoutes } from "#src/booking/routes/reservation-notification-routes";
import { dishRoutes } from "#src/menus/dishes/dish-routes";
import { mealRoutes } from "#src/menus/meals/meal-routes";
import { env } from "#src/config";
import { hikeRoutes } from "#src/hikes/hike-routes";
import { createOverdueScheduler } from "#src/hikes/overdue-scheduler";
import { menuRoutes } from "#src/menus/menu-routes";
import { slotRoutes } from "#src/slots/slot-routes";
import { tableRoutes } from "#src/slots/tables/table-routes";
import { staffBookingRoutes } from "#src/booking/routes/staff-booking-routes";
import { userResponseSchema } from "#src/users/user-schema";
import { userRoutes } from "#src/users/user-routes";
import { waitingListRoutes } from "#src/waiting-list/waiting-list-routes";
import { createWaitingListScheduler } from "#src/waiting-list/offer-scheduler";
import { swaggerPlugin } from "./shared/plugins/swagger.ts";
import { errorHandlerPlugin } from "./shared/plugins/error-handler.ts";
import { listBookingRoutes } from "./booking/routes/list-booking-routes.ts";

export function buildApp(opts: FastifyServerOptions = {}) {
  const server = Fastify({
    logger: true,
    ...opts,
  });

  server.setValidatorCompiler(validatorCompiler);
  server.setSerializerCompiler(serializerCompiler);
  server.register(fastifyJwt, { secret: env.SESSION_SECRET });

  server.register(secureSession, {
    secret: env.SESSION_SECRET,
    salt: env.SESSION_SALT,
    cookie: {
      path: "/",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60,
    },
  });

  server.addHook("preHandler", async (request) => {
    const userId = request.session.get("userId");
    if (userId) {
      const rawUser = await UserRepository.getUserById(userId);
      request.user = rawUser ? userResponseSchema.parse(rawUser) : null;
    }
  });

  server.register(swaggerPlugin);

  server.register(errorHandlerPlugin);

  const BASE_URL = "/api/v1";

  server.register(slotRoutes, { prefix: BASE_URL });
  server.register(tableRoutes, { prefix: `${BASE_URL}/tables` });
  server.register(availabilityRoutes, { prefix: BASE_URL });
  server.register(bookingRoutes, { prefix: BASE_URL });
  server.register(changeBookingRoutes, { prefix: BASE_URL });
  server.register(listBookingRoutes, { prefix: BASE_URL });
  server.register(staffBookingRoutes, { prefix: BASE_URL });
  server.register(cancelBookingRoutes, { prefix: BASE_URL });
  server.register(reservationNotificationRoutes, { prefix: BASE_URL });
  server.register(waitingListRoutes, { prefix: BASE_URL });

  server.register(hikeRoutes, { prefix: `${BASE_URL}/hikes` });

  server.register(authRoutes, { prefix: `${BASE_URL}/auth` });
  server.register(userRoutes, { prefix: `${BASE_URL}/users` });

  server.register(allergenRoutes, { prefix: BASE_URL });

  server.register(dishRoutes, { prefix: `${BASE_URL}/dishes` });
  server.register(menuRoutes, { prefix: `${BASE_URL}/menus` });
  server.register(mealRoutes, { prefix: `${BASE_URL}/meals` });

  return server;
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("server.ts") ||
    process.argv[1].endsWith("server.js"));

if (isMain) {
  const fastify = buildApp();

  // MH-202: only the real server sends overdue alerts, not the apps of the tests
  const overdueScheduler = createOverdueScheduler({ log: fastify.log });
  const waitingListScheduler = createWaitingListScheduler({ log: fastify.log });
  fastify.addHook("onClose", () => overdueScheduler.stop());
  fastify.addHook("onClose", () => waitingListScheduler.stop());

  fastify.listen({ port: env.PORT, host: "0.0.0.0" }, function (err, _address) {
    if (err) {
      fastify.log.error(err);
      process.exit(1);
    }
    overdueScheduler.start();
    waitingListScheduler.start();
  });
}
