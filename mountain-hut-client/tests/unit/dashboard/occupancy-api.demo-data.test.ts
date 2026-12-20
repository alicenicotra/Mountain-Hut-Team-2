import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OccupancySlot } from '../../../src/dashboard/types/occupancy.ts'

const booked = (slot: OccupancySlot) => slot.tables.reduce((sum, table) => sum + table.booked, 0)

// With VITE_USE_MOCKS=true the dashboard works without a backend
describe('occupancy API with demo data', () => {
  let getOccupancy: (from: string, to: string) => Promise<OccupancySlot[]>
  const fetchMock = vi.fn()

  beforeEach(async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'true')
    vi.stubGlobal('fetch', fetchMock)
    vi.resetModules()
    ;({ getOccupancy } = await import('../../../src/dashboard/api/occupancy-api.ts'))
  })

  afterEach(() => {
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('gives lunch and dinner only for the days of the period', async () => {
    const slots = await getOccupancy('2026-12-01', '2026-12-31')

    expect(slots.length).toBeGreaterThan(0)
    for (const slot of slots) {
      expect(slot.date >= '2026-12-01' && slot.date <= '2026-12-31').toBe(true)
      expect(['12:00', '19:00']).toContain(slot.from)
    }
    expect(new Set(slots.map((slot) => slot.id)).size).toBe(slots.length)
  })

  it('includes both the first and the last day of the period', async () => {
    const days = [...new Set((await getOccupancy('2026-12-01', '2026-12-31')).map((slot) => slot.date))]

    const slots = await getOccupancy(days[0], days[2])
    expect([...new Set(slots.map((slot) => slot.date))]).toEqual(days.slice(0, 3))
  })

  it('never books more seats than a table has', async () => {
    const slots = await getOccupancy('2026-12-01', '2026-12-31')

    for (const slot of slots) {
      expect(slot.tables.reduce((sum, table) => sum + table.seats, 0)).toBe(slot.totalSeats)
      for (const table of slot.tables) {
        expect(table.booked).toBeGreaterThanOrEqual(0)
        expect(table.booked).toBeLessThanOrEqual(table.seats)
      }
    }
  })

  it('has every state of the calendar in a few months: no slots, empty, partly booked and full', async () => {
    const slots = await getOccupancy('2026-10-01', '2026-12-31')

    expect(new Set(slots.map((slot) => slot.date)).size).toBeLessThan(92) // some days have no slots
    expect(slots.some((slot) => booked(slot) === 0)).toBe(true)
    expect(slots.some((slot) => booked(slot) > 0 && booked(slot) < slot.totalSeats)).toBe(true)
    expect(slots.some((slot) => booked(slot) === slot.totalSeats)).toBe(true)
  })

  it('shows the same data when the same period is loaded again', async () => {
    const first = await getOccupancy('2026-12-01', '2026-12-31')

    expect(await getOccupancy('2026-12-01', '2026-12-31')).toEqual(first)
  })
})
