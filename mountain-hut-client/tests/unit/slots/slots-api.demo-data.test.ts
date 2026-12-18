import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type SlotsApi = typeof import('../../../src/slots/api/slots-api.ts')

const DAY = '2099-01-15'

// With VITE_USE_MOCKS=true the slots page works without a backend.
// Copying a week has its own tests in slots-api.copy-week-mock.test.ts
describe('slots API with demo data', () => {
  let api: SlotsApi
  const fetchMock = vi.fn()

  beforeEach(async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'true')
    vi.stubGlobal('fetch', fetchMock)
    vi.resetModules()
    api = await import('../../../src/slots/api/slots-api.ts')
  })

  afterEach(() => {
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('adds a new table to the list', async () => {
    const table = await api.createTable({ code: 'T99', seats: 6 })

    expect(table).toMatchObject({ code: 'T99', seats: 6 })
    expect(await api.getTables()).toContainEqual(table)
  })

  it('refuses a table code already used', async () => {
    const before = await api.getTables()

    await expect(api.createTable({ code: 'T1', seats: 4 })).rejects.toMatchObject({
      status: 409,
      message: 'Table code T1 already exists',
    })
    expect(await api.getTables()).toEqual(before)
  })

  it('creates a slot with the seats of its tables, all free', async () => {
    const slot = await api.createSlot({ date: DAY, from: '12:00', to: '14:00', tableIds: [1, 3] })

    expect(slot).toMatchObject({ date: DAY, from: '12:00', to: '14:00', totalSeats: 6 })
    expect(slot.tables.map(({ code, booked }) => [code, booked])).toEqual([['T1', 0], ['T3', 0]])
  })

  it('lists the slots of the day by start time', async () => {
    await api.createSlot({ date: DAY, from: '19:00', to: '21:00', tableIds: [1] })
    await api.createSlot({ date: DAY, from: '12:00', to: '14:00', tableIds: [1] })
    await api.createSlot({ date: '2099-01-16', from: '10:00', to: '11:00', tableIds: [1] })

    expect((await api.getSlots(DAY)).map((slot) => slot.from)).toEqual(['12:00', '19:00'])
  })

  it('refuses a slot that overlaps another one, but accepts one that starts when it ends', async () => {
    await api.createSlot({ date: DAY, from: '12:00', to: '14:00', tableIds: [1] })

    await expect(
      api.createSlot({ date: DAY, from: '13:00', to: '15:00', tableIds: [1] }),
    ).rejects.toMatchObject({ status: 409, message: 'Slot overlaps with existing slot 12:00-14:00' })

    await api.createSlot({ date: DAY, from: '14:00', to: '16:00', tableIds: [1] })
    expect(await api.getSlots(DAY)).toHaveLength(2)
  })

  it('does not copy a week onto itself, nor a week without slots', async () => {
    await expect(
      api.copyWeek({ sourceWeekStart: '2099-01-12', targetWeekStart: '2099-01-12', weeks: 1 }),
    ).rejects.toMatchObject({ status: 400, message: 'Source and destination weeks must not overlap' })

    await expect(
      api.copyWeek({ sourceWeekStart: '2099-01-12', targetWeekStart: '2099-01-19', weeks: 1 }),
    ).rejects.toMatchObject({ status: 404, message: 'Source week has no slots' })
  })
})
