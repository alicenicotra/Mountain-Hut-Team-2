import type { PlannedOffer } from "./offer-rules.ts";

export type CommittedOffer = Readonly<Pick<PlannedOffer, "entryId" | "expiresAt"> & { slotId: number }>;
type OfferHandler = (offer: CommittedOffer) => Promise<void>;
let registration: { consume: OfferHandler } | undefined;

/** MH-268 registers one consumer at server startup and unregisters it on close. */
export function registerOfferHandler(consumer: OfferHandler) {
  if (registration) throw new Error("A waiting list offer handler is already registered");
  const current = { consume: consumer };
  registration = current;
  return () => {
    if (registration === current) registration = undefined;
  };
}

/** Best effort only. Never report a committed booking as failed if delivery fails. */
export async function publishOffers(offers: readonly CommittedOffer[]) {
  const consume = registration?.consume;
  if (!consume) return;
  for (const offer of offers) {
    try {
      await consume(offer);
    } catch (error) {
      console.error("Waiting list offer handler failed", { entryId: offer.entryId, error });
    }
  }
}
