import { describe, expect, it } from 'vitest'
import {
  dayOfMonth,
  firstOfMonth,
  formatMonth,
  formatWeek,
  isSameMonth,
  monthWeeks,
  shiftMonth,
  visibleRange,
  weekDays,
} from '../../../src/dashboard/utils/calendar.ts'
import { startOfWeek } from '../../../src/shared/utils/date.ts'

// Story MH-12: date helpers of the staff dashboard calendar (weeks start on Monday)
describe('dashboard calendar helpers', () => {
  it('finds the Monday of the week of any day', () => {
    expect(startOfWeek('2026-12-01')).toBe('2026-11-30') // Tuesday
    expect(startOfWeek('2026-11-30')).toBe('2026-11-30') // Monday
    expect(startOfWeek('2026-12-06')).toBe('2026-11-30') // Sunday belongs to the week before
  })

  it('lists the 7 days of a week, also across months and years', () => {
    expect(weekDays('2026-12-31')).toEqual([
      '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
    ])
  })

  it('moves by whole months from the first day', () => {
    expect(firstOfMonth('2026-12-15')).toBe('2026-12-01')
    expect(shiftMonth('2026-12-15', 1)).toBe('2027-01-01')
    expect(shiftMonth('2026-12-15', -1)).toBe('2026-11-01')
    // the 31st must not skip the next month
    expect(shiftMonth('2026-01-31', 1)).toBe('2026-02-01')
  })

  it.each([
    ['2027-02-10', 4, '2027-02-01', '2027-02-28'], // starts on Monday, 28 days
    ['2026-12-15', 5, '2026-11-30', '2027-01-03'],
    ['2026-08-10', 6, '2026-07-27', '2026-09-06'], // starts on Saturday, 31 days
  ])('shows whole weeks for the month of %s', (date, weeks, first, last) => {
    const grid = monthWeeks(date)
    expect(grid).toHaveLength(weeks)
    expect(grid.every((week) => week.length === 7)).toBe(true)
    expect(grid[0][0]).toBe(first)
    expect(grid[weeks - 1][6]).toBe(last)
    expect(visibleRange('month', date)).toEqual({ from: first, to: last })
  })

  it('asks for one week in the week view', () => {
    expect(visibleRange('week', '2026-12-15')).toEqual({ from: '2026-12-14', to: '2026-12-20' })
  })

  it('formats the period titles and the day number', () => {
    expect(formatMonth('2026-12-15')).toBe('December 2026')
    expect(formatWeek('2026-12-31')).toBe('28 Dec – 3 Jan 2027')
    expect(dayOfMonth('2026-12-05')).toBe(5)
    expect(isSameMonth('2026-12-01', '2026-12-31')).toBe(true)
    expect(isSameMonth('2026-11-30', '2026-12-01')).toBe(false)
  })
})
