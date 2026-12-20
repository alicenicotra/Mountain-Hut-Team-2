# MH-16 waiting list offers

Use `withOfferTransaction(async (tx, reconcile) => { ... })` for operations that change booking capacity. Call `await reconcile(slotId)` inside that transaction so released seats and new table holds are committed atomically.

The server scheduler periodically reconciles slots, then scans active offers whose `offerEmailSentAt` is still null. Successful delivery records the timestamp; failed deliveries are retried after the configured delay. This scan is the only offer-email delivery path; do not add a post-commit offer handler alongside it.

Accepting an offer creates the booking in a transaction and sends the normal booking confirmation afterward. When a slot starts, reconciliation removes its waiting-list requests and offers without sending an email.
