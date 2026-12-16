import { describe, expect, it } from 'vitest'
import { matchesReservation } from '../../../src/booking/rules/reservation-search.ts'
import type { StaffBooking } from '../../../src/booking/types/booking.ts'

function booking(overrides: Partial<StaffBooking> = {}): StaffBooking {
  return {
    bookingId: 12,
    status: 'PLACED',
    partySize: 2,
    description: 'Gluten free, table near the window',
    allergens: [],
    date: '2026-12-11', // a Friday
    slot: { id: 5, from: '19:00', to: '21:00' },
    hiker: { id: 7, name: 'Mario', surname: 'Rossi', phoneNumber: null, email: null },
    tables: [{ id: 3, code: 'T3', seats: 2 }],
    ...overrides,
  }
}

// MH-249: the search field of Manage reservations
describe('matchesReservation', () => {
  it('matches everything when the search is empty or only spaces', () => {
    expect(matchesReservation(booking(), '')).toBe(true)
    expect(matchesReservation(booking(), '   ')).toBe(true)
  })

  it.each(['mario', 'ROSSI', 'Mario Rossi', '  rossi  ', 'ari'])('finds the hiker by name: "%s"', (query) => {
    expect(matchesReservation(booking(), query)).toBe(true)
  })

  it('finds a walk-in hiker without a surname', () => {
    const walkIn = booking({ hiker: { id: 8, name: 'Anna', surname: null, phoneNumber: null, email: null } })
    expect(matchesReservation(walkIn, 'anna')).toBe(true)
    expect(matchesReservation(walkIn, 'null')).toBe(false)
  })

  it('finds the booking by its id, with or without #', () => {
    expect(matchesReservation(booking(), '#12')).toBe(true)
    expect(matchesReservation(booking(), '12')).toBe(true)
  })

  it('with #, finds only that exact booking', () => {
    expect(matchesReservation(booking({ bookingId: 123 }), '#12')).toBe(false)
    expect(matchesReservation(booking({ bookingId: 12 }), '#1')).toBe(false)
  })

  it('finds the notes, ignoring case', () => {
    expect(matchesReservation(booking(), 'GLUTEN')).toBe(true)
    expect(matchesReservation(booking(), 'window')).toBe(true)
    expect(matchesReservation(booking({ description: null }), 'gluten')).toBe(false)
  })

  it.each(['2026-12-11', '12-11', 'Fri 11 Dec', 'friday', 'december'])('finds the date: "%s"', (query) => {
    expect(matchesReservation(booking(), query)).toBe(true)
  })

  it('does not match a different hiker, note or date', () => {
    expect(matchesReservation(booking(), 'verdi')).toBe(false)
    expect(matchesReservation(booking(), 'vegan')).toBe(false)
    expect(matchesReservation(booking(), '2026-12-12')).toBe(false)
  })
})
