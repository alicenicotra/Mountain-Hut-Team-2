import { describe, expect, it } from "vitest";
import { appendToGroup } from "#src/shared/collections";
import { AppError } from "#src/shared/errors";
import {
  normalizePhoneNumber,
  phoneField,
  passwordField,
} from "#src/shared/fields";
import { HUT_TIME_ZONE, dateTimeParts } from "#src/shared/date-time";

describe("shared refactor helpers", () => {
  it("preserves group and value insertion order", () => {
    const groups = new Map<number, string[]>();
    appendToGroup(groups, 2, "a");
    appendToGroup(groups, 1, "b");
    appendToGroup(groups, 2, "c");
    expect([...groups]).toEqual([
      [2, ["a", "c"]],
      [1, ["b"]],
    ]);
  });
  it("preserves domain error identity, message and status", () => {
    class TestDomainError extends AppError<409> {}
    const error = new TestDomainError(409, "Conflict");
    expect(error).toBeInstanceOf(AppError);
    expect(error).toBeInstanceOf(TestDomainError);
    expect(error.name).toBe("TestDomainError");
    expect(error.message).toBe("Conflict");
    expect(error.statusCode).toBe(409);
  });
  it("keeps phone normalization and password validation", () => {
    expect(normalizePhoneNumber("+39 333-1234567")).toBe("+393331234567");
    expect(phoneField.parse("+39 333-1234567")).toBe("+393331234567");
    expect(passwordField.safeParse("1234567").success).toBe(false);
    expect(passwordField.safeParse("12345678").success).toBe(true);
  });
  it("uses the hut timezone across midnight", () => {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: HUT_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    expect(
      dateTimeParts(formatter, new Date("2026-07-01T22:30:00Z")),
    ).toMatchObject({ year: "2026", month: "07", day: "02" });
  });
});
