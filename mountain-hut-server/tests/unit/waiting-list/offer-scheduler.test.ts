import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("#src/waiting-list/offer-engine", () => ({
  processWaitingLists: vi.fn(),
}));
import {
  createWaitingListScheduler,
  WAITING_LIST_CHECK_INTERVAL_MS,
} from "../../../src/waiting-list/offer-scheduler.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("waiting-list scheduler", () => {
  it("joins concurrent checks instead of running them twice", async () => {
    let release!: () => void;
    const process = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const scheduler = createWaitingListScheduler({
      log: { error: vi.fn() },
      process,
      deliver: vi.fn().mockResolvedValue(undefined),
    });
    const first = scheduler.runOnce();
    expect(scheduler.runOnce()).toBe(first);
    await Promise.resolve();
    expect(process).toHaveBeenCalledTimes(1);
    release();
    await first;
    await scheduler.stop();
  });
  it("runs immediately and periodically, then stops", async () => {
    vi.useFakeTimers();
    const process = vi.fn().mockResolvedValue([]);
    const scheduler = createWaitingListScheduler({
      log: { error: vi.fn() },
      process,
      deliver: vi.fn().mockResolvedValue(undefined),
    });
    scheduler.start();
    scheduler.start();
    await scheduler.runOnce();
    expect(process).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(WAITING_LIST_CHECK_INTERVAL_MS);
    expect(process).toHaveBeenCalledTimes(2);
    await scheduler.stop();
    await vi.advanceTimersByTimeAsync(WAITING_LIST_CHECK_INTERVAL_MS);
    expect(process).toHaveBeenCalledTimes(2);
  });
  it("logs a failure and allows a subsequent check", async () => {
    const error = vi.fn();
    const process = vi
      .fn()
      .mockRejectedValueOnce(new Error("db failure"))
      .mockResolvedValue([]);
    const scheduler = createWaitingListScheduler({
      log: { error },
      process,
      deliver: vi.fn().mockResolvedValue(undefined),
    });
    await scheduler.runOnce();
    expect(error).toHaveBeenCalledTimes(1);
    await scheduler.runOnce();
    expect(process).toHaveBeenCalledTimes(2);
  });
});
