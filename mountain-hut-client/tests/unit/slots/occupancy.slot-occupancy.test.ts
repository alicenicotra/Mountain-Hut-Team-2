import { describe, expect, it } from 'vitest'
import { slotOccupancy, tableBooked } from '../../../src/slots/utils/occupancy.ts'
import type { SlotTable, TimeSlot } from '../../../src/slots/types/slot.ts'

function slot(tables: SlotTable[]): TimeSlot {
  return {
    id: 1,
    date: '2026-12-11',
    from: '12:00',
    to: '14:00',
    totalSeats: tables.reduce((sum, table) => sum + table.seats, 0),
    tables,
    menus: [],
  }
}

const table = (code: string, seats: number, booked: number): SlotTable => ({ id: seats * 10 + booked, code, seats, booked })

// Story MH-12 (task MH-121): booked and available seats of a slot on the Manage slots page
describe('slot occupancy', () => {
  it('sums the booked seats and the seats of the tables', () => {
    expect(slotOccupancy(slot([table('T1', 2, 1), table('T2', 4, 3)]))).toEqual({ booked: 4, total: 6 })
  })

  it('a slot without bookings has every seat available', () => {
    expect(slotOccupancy(slot([table('T1', 2, 0), table('T2', 4, 0)]))).toEqual({ booked: 0, total: 6 })
  })

  it('a full slot has as many booked seats as seats', () => {
    expect(slotOccupancy(slot([table('T1', 2, 2), table('T2', 4, 4)]))).toEqual({ booked: 6, total: 6 })
  })

  it('a slot without tables has no seats', () => {
    expect(slotOccupancy(slot([]))).toEqual({ booked: 0, total: 0 })
  })

  it('never counts more booked seats than a table has', () => {
    expect(slotOccupancy(slot([table('T1', 2, 5), table('T2', 4, 1)]))).toEqual({ booked: 3, total: 6 })
  })

  it('counts a table without a booked field as not booked', () => {
    const fresh = { id: 1, code: 'T1', seats: 2 } as SlotTable // e.g. a just created slot
    expect(slotOccupancy(slot([fresh, table('T2', 4, 1)]))).toEqual({ booked: 1, total: 6 })
  })
})

describe('table booked seats', () => {
  it('returns the booked seats of the table', () => {
    expect(tableBooked(table('T3', 4, 1))).toBe(1)
  })

  it('keeps the booked seats between 0 and the seats of the table', () => {
    expect(tableBooked(table('T1', 2, 3))).toBe(2)
    expect(tableBooked({ id: 1, code: 'T1', seats: 2 } as SlotTable)).toBe(0)
  })
})
