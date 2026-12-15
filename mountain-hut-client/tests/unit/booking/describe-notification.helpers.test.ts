import { describe, expect, it } from 'vitest'
import {
  describeNotification,
  fieldLabel,
  formatChangeValue,
} from '../../../src/booking/notifications/describe-notification.ts'
import { groupUnreadByReservation } from '../../../src/booking/notifications/notifications-context.ts'
import { notification } from './notification-fixtures.ts'

describe('describeNotification (MH-245)', () => {
  it('describes a moved time slot using the old slot', () => {
    expect(describeNotification(notification())).toBe(
      'Your reservation on Fri 18 Dec, 12:00–14:00 was moved to 13:00–15:00.',
    )
  })

  it('lists other changes after a slot move', () => {
    const n = notification({
      changes: [
        { field: 'timeSlot', before: '12:00–14:00', after: '13:00–15:00' },
        { field: 'partySize', before: '2', after: '4' },
      ],
    })
    expect(describeNotification(n)).toBe(
      'Your reservation on Fri 18 Dec, 12:00–14:00 was moved to 13:00–15:00 (party size 2 → 4).',
    )
  })

  it('describes changes without a slot move using the current slot', () => {
    const n = notification({ changes: [{ field: 'table', before: 'T1', after: 'T3' }] })
    expect(describeNotification(n)).toBe('Your reservation on Fri 18 Dec, 13:00–15:00 was changed: table T1 → T3.')
  })

  it('uses the old day and slot when the reservation moved to another day', () => {
    const n = notification({
      changes: [
        { field: 'date', before: '2026-12-17', after: '2026-12-18' },
        { field: 'timeSlot', before: '12:00–14:00', after: '13:00–15:00' },
      ],
    })
    expect(describeNotification(n)).toBe(
      'Your reservation on Thu 17 Dec, 12:00–14:00 was moved to Fri 18 Dec, 13:00–15:00.',
    )
  })

  it('mentions changed notes without their text, and lists allergens', () => {
    const n = notification({
      changes: [
        { field: 'description', before: null, after: 'A very long note' },
        { field: 'allergens', before: 'Milk', after: null },
      ],
    })
    expect(describeNotification(n)).toBe(
      'Your reservation on Fri 18 Dec, 13:00–15:00 was changed: notes updated, allergens Milk → —.',
    )
  })

  it('describes a cancellation', () => {
    const n = notification({ type: 'CANCELLED', changes: [] })
    expect(describeNotification(n)).toBe('Your reservation on Fri 18 Dec, 13:00–15:00 was cancelled by the hut staff.')
  })

  it('has a fallback when the change list is empty', () => {
    expect(describeNotification(notification({ changes: [] }))).toBe(
      'Your reservation on Fri 18 Dec, 13:00–15:00 was changed by the hut staff.',
    )
  })
})

describe('notification helpers (MH-245)', () => {
  it('labels known fields and keeps unknown ones as they are', () => {
    expect(fieldLabel('partySize')).toBe('Party size')
    expect(fieldLabel('somethingNew')).toBe('somethingNew')
  })

  it('formats old → new with a dash for missing values', () => {
    expect(formatChangeValue({ field: 'menu', before: null, after: 'Polenta' })).toBe('— → Polenta')
  })

  it('groups only unread notifications by reservation', () => {
    const map = groupUnreadByReservation([
      notification({ id: 1, reservationId: 7 }),
      notification({ id: 2, reservationId: 7 }),
      notification({ id: 3, reservationId: 8, read: true }),
    ])
    expect(map.get(7)?.map((n) => n.id)).toEqual([1, 2])
    expect(map.has(8)).toBe(false)
  })
})
