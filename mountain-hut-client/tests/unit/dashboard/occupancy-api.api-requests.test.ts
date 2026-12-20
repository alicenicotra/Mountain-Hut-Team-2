import { afterEach, describe, expect, it, vi } from 'vitest'
import { getOccupancy } from '../../../src/dashboard/api/occupancy-api.ts'
import { ApiError } from '../../../src/shared/api/client.ts'

function fakeResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

// Story MH-12: the dashboard asks for every slot of the calendar with one request
describe('occupancy API', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('calls GET /api/v1/slots with the from and to dates', async () => {
    const slots = [
      {
        id: 9,
        date: '2026-12-01',
        from: '12:00',
        to: '14:00',
        totalSeats: 2,
        tables: [{ id: 7, code: 'T1', seats: 2, booked: 1 }],
        menus: [{ id: 4, name: 'Hut Lunch', type: 'TEMPLATE' }],
      },
    ]
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(200, slots))
    vi.stubGlobal('fetch', fetchMock)

    await expect(getOccupancy('2026-11-30', '2027-01-03')).resolves.toEqual(slots)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/slots?from=2026-11-30&to=2027-01-03')
  })

  it('throws an ApiError with the server message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(fakeResponse(400, { error: 'Invalid query parameters' })))

    const request = getOccupancy('2026-12-01', '2026-11-01')
    await expect(request).rejects.toBeInstanceOf(ApiError)
    await expect(request).rejects.toThrow('Invalid query parameters')
  })
})
