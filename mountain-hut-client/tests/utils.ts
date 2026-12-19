// TODO: Format

import { randomUUID } from 'node:crypto'

//
// SHARED VARIABLES
//
export const HUT_TIME_ZONE = "Europe/Rome";
export const WARDEN = { email: 'warden@example.com', password: 'warden' }

export const PASSWORD = 'Password123!'
export const EMPLOYEE = { email: 'test.employee@example.com', password: PASSWORD }

export const SECOND = 1000
export const HOUR = 60 * 60 * SECOND

//
// FORMATTING
//

let counter = 0;

/**
  * @returns a unique phone number.
  */
export function uniquePhone(): string {
  counter += 1;
  const digits = `${Date.now() % 1_000_000}${counter}`
    .padStart(8, "0")
    .slice(-8);
  return `+3933${digits}`;
}

/**
  * @returns a unique name.
  */
export function unique(name: string) {
return `${name} ${randomUUID().slice(0, 8)}`;
}



/**
  * @
  */
export function hutDate(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: HUT_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}


/**
  * @returns a "YYYY-MM-DD" date in local time
  */
export function toDateString(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}
