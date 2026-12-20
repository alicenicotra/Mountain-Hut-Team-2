import { describe, expect, it } from 'vitest'
import { STATUS_STYLE, dayCellStyle, dayLabel, occupancyOf, slotsByDate } from '../../../src/dashboard/utils/occupancy.ts'
import type { OccupancySlot } from '../../../src/dashboard/types/occupancy.ts'

function slot(overrides: Partial<OccupancySlot> = {}): OccupancySlot {
  return {
    id: 1,
    date: '2026-12-15',
    from: '12:00',
    to: '14:00',
    totalSeats: 6,
    tables: [
      { id: 1, code: 'T1', seats: 2, booked: 0 },
      { id: 3, code: 'T3', seats: 4, booked: 0 },
    ],
    menus: [],
    ...overrides,
  }
}

const withBooked = (t1: number, t3: number, extra: Partial<OccupancySlot> = {}) =>
  slot({
    tables: [
      { id: 1, code: 'T1', seats: 2, booked: t1 },
      { id: 3, code: 'T3', seats: 4, booked: t3 },
    ],
    ...extra,
  })

// Story MH-12: booked and remaining capacity of slots and days
describe('occupancy of slots and days', () => {
  it('a day without slots has no slots and no seats', () => {
    expect(occupancyOf([])).toEqual({ booked: 0, total: 0, free: 0, status: 'no-slots' })
  })

  it('sums the booked seats of the tables', () => {
    expect(occupancyOf([withBooked(2, 2)])).toEqual({ booked: 4, total: 6, free: 2, status: 'partly-booked' })
  })

  it('tells apart empty, partly booked and full slots', () => {
    expect(occupancyOf([withBooked(0, 0)]).status).toBe('no-bookings')
    expect(occupancyOf([withBooked(0, 1)]).status).toBe('partly-booked')
    expect(occupancyOf([withBooked(2, 4)]).status).toBe('full')
  })

  it('a day is full only when every slot is full', () => {
    expect(occupancyOf([withBooked(2, 4), withBooked(0, 0, { id: 2, from: '19:00' })])).toMatchObject({
      booked: 6,
      total: 12,
      status: 'partly-booked',
    })
    expect(occupancyOf([withBooked(2, 4), withBooked(2, 4, { id: 2 })]).status).toBe('full')
  })

  it('never counts more booked seats than a table has', () => {
    expect(occupancyOf([withBooked(5, 0)])).toMatchObject({ booked: 2, free: 4 })
  })

  it('a slot without tables has no seats left', () => {
    expect(occupancyOf([slot({ totalSeats: 0, tables: [] })])).toEqual({ booked: 0, total: 0, free: 0, status: 'full' })
  })

  it('groups slots by day, sorted by start time', () => {
    const dinner = slot({ id: 2, from: '19:00', to: '21:00' })
    const lunch = slot({ id: 1 })
    const other = slot({ id: 3, date: '2026-12-16' })
    const byDate = slotsByDate([dinner, other, lunch])
    expect(byDate.get('2026-12-15')?.map((s) => s.id)).toEqual([1, 2])
    expect(byDate.get('2026-12-16')?.map((s) => s.id)).toEqual([3])
    expect(byDate.has('2026-12-17')).toBe(false)
  })

  it('describes a day for screen readers', () => {
    // Node and browsers differ on the comma after the weekday
    expect(dayLabel('2026-12-15', [withBooked(2, 2)], 'ready')).toMatch(
      /^Tuesday,? 15 December 2026: Partly booked, 1 slot, 4 of 6 seats booked$/,
    )
    expect(dayLabel('2026-12-15', undefined, 'ready')).toMatch(/^Tuesday,? 15 December 2026: No slots$/)
    expect(dayLabel('2026-12-15', undefined, 'loading')).toMatch(/^Tuesday,? 15 December 2026: loading$/)
  })

  it('never says "No slots" when the slots could not be loaded', () => {
    expect(dayLabel('2026-12-15', undefined, 'error')).toMatch(/^Tuesday,? 15 December 2026: occupancy not available$/)
    expect(dayCellStyle('error', 'no-slots')).not.toBe(STATUS_STYLE['no-slots'].cell)
    expect(dayCellStyle('ready', 'full')).toBe(STATUS_STYLE.full.cell)
  })
})
