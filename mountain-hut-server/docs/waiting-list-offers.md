# MH-16 waiting list offers

Use `withOfferTransaction(async (tx, reconcile) => { ... })` for operations that change capacity. After releasing seats, call `await reconcile(slotId)` inside that transaction. The engine collects newly allocated offers across slots and publishes them after SQLite commits. Rollback discards the batch. The scheduler uses this same path once per slot.

## MH-268 integration

Register one asynchronous consumer before starting the scheduler in the server process. For example, with the delivery function supplied by MH-268:

```ts
import { registerOfferHandler } from "#src/waiting-list/offer-events";

const unregister = registerOfferHandler(notifyWaitingListOffer);
fastify.addHook("onClose", async () => { unregister(); });
```

The consumer receives `{ entryId, slotId, expiresAt }`. Load the current entry and its owner, verify that the same offer is still active, and use the entry ID and expiry for deduplication. Never send from the transaction or process the scheduler return value a second time.

The hook is in memory. It does not send email or persist retries. Without a registered handler, no delivery takes place. Handler errors are logged and do not undo a booking or prevent delivery to the next handler invocation. A later scheduler tick does not replay existing offers. Keep the consumer fast because the caller awaits it.
