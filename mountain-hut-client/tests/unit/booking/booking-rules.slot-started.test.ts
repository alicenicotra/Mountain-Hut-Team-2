import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { slotHasStarted } from '../../../src/booking/rules/booking-rules.ts'

// Every "now" is a UTC instant, so the result must not depend on the time zone of the
// browser (or of the machine running the tests): the slot times are hut times, in Rome.
const at = (iso: string) => new Date(iso).getTime()

describe('slotHasStarted', () => {
  it.each([
    // winter: Rome is UTC+1, so 12:00 at the hut is 11:00 UTC
    ['earlier today', '2026-11-04', '11:59', true],
    ['exactly now', '2026-11-04', '12:00', true],
    ['later today', '2026-11-04', '12:01', false],
    ['on a past day, even if later in the day', '2026-11-03', '23:00', true],
    ['on a future day, even if earlier in the day', '2026-11-05', '08:00', false],
  ])('a slot starting %s', (_label, date, from, expected) => {
    expect(slotHasStarted(date, from, at('2026-11-04T11:00:00Z'))).toBe(expected)
  })

  it('follows summer time at the hut (UTC+2)', () => {
    const now = at('2026-07-01T10:00:00Z')
    expect(slotHasStarted('2026-07-01', '12:00', now)).toBe(true)
    expect(slotHasStarted('2026-07-01', '12:01', now)).toBe(false)
  })

  describe('in a browser in New York', () => {
    const browserTimeZone = process.env.TZ
    beforeAll(() => {
      process.env.TZ = 'America/New_York'
    })
    afterAll(() => {
      if (browserTimeZone === undefined) delete process.env.TZ
      else process.env.TZ = browserTimeZone
    })

    // PR #144 review: at 11:30 UTC the browser reads 06:30, but at the hut it is already
    // 12:30, so the 12:00 slot has started and its reservations cannot be canceled
    it('uses the hut time, not the time of the browser', () => {
      const now = at('2026-12-17T11:30:00Z')
      expect(new Date(now).getHours()).toBe(6)
      expect(slotHasStarted('2026-12-17', '12:00', now)).toBe(true)
      expect(slotHasStarted('2026-12-17', '13:00', now)).toBe(false)
    })
  })
})
