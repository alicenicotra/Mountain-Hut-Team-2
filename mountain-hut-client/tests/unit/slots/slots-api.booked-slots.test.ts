import { afterEach, describe, expect, it, vi } from 'vitest'
import { getSlots } from '../../../src/slots/api/slots-api.ts'

function fakeResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

// Task MH-121: the slots of one day come from GET /slots?from=DAY&to=DAY (?date= is no longer accepted)
describe('slots API: slots of a day', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('asks for the day with from and to, and returns the booked seats of each table', async () => {
    const slots = [
      {
        id: 1,
        date: '2026-12-11',
        from: '12:00',
        to: '14:00',
        totalSeats: 6,
        tables: [
          { id: 1, code: 'T1', seats: 2, booked: 0 },
          { id: 2, code: 'T2', seats: 4, booked: 3 },
        ],
        menus: [{ id: 4, name: 'Hut Lunch', type: 'TEMPLATE' }],
      },
    ]
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(200, slots))
    vi.stubGlobal('fetch', fetchMock)

    await expect(getSlots('2026-12-11')).resolves.toEqual(slots)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/slots?from=2026-12-11&to=2026-12-11')
  })
})
