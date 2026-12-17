import { processWaitingLists } from "./offer-engine.ts";
import { deliverPendingWaitingListOfferEmails } from "./offer-notification.ts";
import type { EmailSender } from "../notifications/sender.ts";

export const WAITING_LIST_CHECK_INTERVAL_MS = 15_000;

export function createWaitingListScheduler({
  log,
  process = processWaitingLists,
  deliver,
  sendEmail,
  now,
}: {
  log: { error(details: object, message: string): void };
  process?: () => Promise<unknown>;
  deliver?: () => Promise<void>;
  sendEmail?: EmailSender["send"];
  now?: () => Date;
}) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let current: Promise<void> | undefined;
  const retryAt = new Map<number, number>();
  const deliverOffers = deliver ?? (() =>
    deliverPendingWaitingListOfferEmails({ retryAt, log, now, sendEmail }));

  function runOnce(): Promise<void> {
    current ??= Promise.resolve()
      .then(async () => {
        try {
          await process();
        } catch (error) {
          log.error({ err: error }, "Waiting list processing failed");
        }
        try {
          await deliverOffers();
        } catch (error) {
          log.error({ err: error }, "Waiting list offer delivery failed");
        }
      })
      .finally(() => {
        current = undefined;
      });
    return current;
  }

  return {
    runOnce,
    start() {
      if (timer !== undefined) return;
      void runOnce();
      timer = setInterval(() => void runOnce(), WAITING_LIST_CHECK_INTERVAL_MS);
    },
    async stop() {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
      await current;
    },
  };
}
