export function formatHutDate(offsetDays: number): string {
  const target = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(target);
}

export const randomPhone = () =>
  `+393${Math.floor(100_000_000 + Math.random() * 900_000_000)}`;
