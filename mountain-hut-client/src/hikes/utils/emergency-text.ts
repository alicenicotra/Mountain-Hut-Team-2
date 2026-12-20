import type { EmergencyDetails } from "../types/hike.ts";

const NOT_PROVIDED = "Not provided";

// "Mon 14 Dec 2026, 16:00 CET": written out, with the time zone, for rescue services
export function formatEmergencyTime(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  const date = d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  });
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone,
  });
  return `${date}, ${time}`;
}

export function fullName(person: { name: string; surname: string | null }): string {
  return person.surname ? `${person.name} ${person.surname}` : person.name;
}

// One line for the status, the same words as on the page
export function emergencyStatus(details: EmergencyDetails, nowMs: number = Date.now()): string {
  if (details.outcome === "CANCELLED") return "Cancelled";
  if (details.completedAt) return "Completed (back at the hut)";
  if (details.overdue.isOverdue && details.overdue.hoursOverdue !== null) {
    const h = details.overdue.hoursOverdue;
    return `OVERDUE by ${h} ${h === 1 ? "hour" : "hours"}`;
  }
  // Same rule as Active hikes: a hike is upcoming until its departure time
  if (Date.parse(details.departureAt) > nowMs) return "Not departed yet";
  return "On the mountain";
}

/**
 * MH-260: plain-text summary to paste into a message or read on the phone.
 * One fact per line, label first. `timeZone` is only for tests.
 */
export function emergencyDetailsText(details: EmergencyDetails, timeZone?: string): string {
  const time = (iso: string) => formatEmergencyTime(iso, timeZone);
  const lines = [
    `EMERGENCY DETAILS – Hike #${details.id}`,
    `Status: ${emergencyStatus(details)}`,
    `Hiker: ${fullName(details.hiker)}`,
    `Hiker phone: ${details.hiker.phoneNumber ?? NOT_PROVIDED}`,
    `Emergency contact phone: ${details.emergencyContactPhone ?? NOT_PROVIDED}`,
    `Party size: ${details.partySize} (hiker included)`,
    ...details.partyMembers.map(
      (member, i) => `Member ${i + 1}: ${fullName(member)}, phone ${member.phoneNumber ?? NOT_PROVIDED}`,
    ),
    `Destination: ${details.destination}`,
    `Route: ${details.routeDescription
      .split(/\r?\n/)
      .map((line) => line.trim())
      .join(" / ")}`,
    `Passage points: ${details.intermediatePoints.length > 0 ? details.intermediatePoints.join(" → ") : "None"}`,
    `Departure: ${time(details.departureAt)}`,
    `Expected return: ${time(details.expectedReturnAt)}`,
    `Returned: ${details.completedAt ? time(details.completedAt) : "Not yet"}`,
  ];
  if (details.overdue.alertCount > 0) {
    const latest = details.overdue.latestNotifiedAt;
    lines.push(
      `Overdue alerts sent: ${details.overdue.alertCount}${latest ? ` (latest ${time(latest)})` : ""}`,
    );
  }
  return lines.join("\n");
}
