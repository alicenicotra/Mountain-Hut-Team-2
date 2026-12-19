// TODO: Format

import { randomUUID } from 'node:crypto'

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
