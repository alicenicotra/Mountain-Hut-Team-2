import { processWaitingLists } from "./offer-engine.ts";

export const WAITING_LIST_CHECK_INTERVAL_MS = 15_000;

export function createWaitingListScheduler({ log, process = processWaitingLists }: {
  log: { error(details: object, message: string): void };
  process?: () => Promise<unknown>;
}) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let current: Promise<void> | undefined;

  function runOnce(): Promise<void> {
    current ??= Promise.resolve().then(() => process()).then(() => undefined)
      .catch((error: unknown) => {
        log.error({ err: error }, "Waiting list processing failed");
      }).finally(() => { current = undefined; });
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
