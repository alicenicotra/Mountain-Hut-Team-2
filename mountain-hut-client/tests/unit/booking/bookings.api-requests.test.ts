import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  changeBooking,
  cancelBooking,
  createBooking,
  createStaffBooking,
  getMyBookings,
  getStaffBookings,
  updateStaffBooking,
} from '../../../src/booking/api/bookings-api.ts'
import { ApiError } from '../../../src/shared/api/client.ts'

// Minimal fake of a fetch Response
function fakeResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

describe('bookings API', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('getMyBookings calls GET /api/v1/bookings/mine and returns the list', async () => {
    const data = [
      {
        id: 12,
        date: '2026-11-05',
        slotId: 15,
        from: '19:00',
        to: '21:00',
        partySize: 2,
        status: 'PLACED',
        createdAt: '2026-11-04 14:14:03',
        reservations: [{ reservationId: 12, tableId: 19, seats: 2 }],
      },
    ]
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(200, data))
    vi.stubGlobal('fetch', fetchMock)

    const bookings = await getMyBookings()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/bookings/mine')
    expect(bookings).toEqual(data)
  })

  // MH-249: the staff list of reservations
  it('getStaffBookings calls GET /api/v1/bookings with from and to, and returns the list', async () => {
    const data = [
      {
        bookingId: 12,
        status: 'PLACED',
        partySize: 2,
        description: 'No peanuts',
        allergens: [{ id: 3, name: 'Peanuts' }],
        date: '2026-12-11',
        slot: { id: 5, from: '19:00', to: '21:00' },
        hiker: {
          id: 7,
          name: 'Mario',
          surname: 'Rossi',
          phoneNumber: '+393331234567',
          email: 'mario.rossi@example.com',
        },
        tables: [{ id: 3, code: 'T3', seats: 2 }],
      },
      {
        bookingId: 13,
        status: 'CANCELED',
        partySize: 1,
        description: null,
        allergens: [],
        date: '2026-12-12',
        slot: { id: 6, from: '12:00', to: '14:00' },
        hiker: { id: 8, name: 'Anna', surname: null, phoneNumber: null, email: null },
        tables: [],
      },
    ]
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(200, data))
    vi.stubGlobal('fetch', fetchMock)

    const bookings = await getStaffBookings('2026-12-10', '2027-01-09')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/bookings?from=2026-12-10&to=2027-01-09')
    expect(bookings).toEqual(data)
  })

  it('getStaffBookings returns an empty list when there are no reservations in the range', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(fakeResponse(200, [])))

    await expect(getStaffBookings('2026-12-10', '2027-01-09')).resolves.toEqual([])
  })

  it('getStaffBookings throws ApiError with status and backend message for a hiker (403)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(fakeResponse(403, { error: 'Staff only' })),
    )

    const error = await getStaffBookings('2026-12-10', '2027-01-09').catch((e) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(403)
    expect(error.message).toContain('Staff only')
  })

  // MH-240: staff change a placed reservation
  it('updateStaffBooking sends PATCH /api/v1/bookings/:id with only the changes, and returns the booking', async () => {
    const updated = {
      bookingId: 12,
      status: 'PLACED',
      partySize: 4,
      description: null,
      allergens: [{ id: 1, name: 'Gluten' }],
      date: '2026-12-11',
      slot: { id: 5, from: '19:00', to: '21:00' },
      hiker: { id: 7, name: 'Mario', surname: 'Rossi', phoneNumber: null, email: null },
      tables: [{ id: 4, code: 'T4', seats: 4 }],
    }
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(200, updated))
    vi.stubGlobal('fetch', fetchMock)

    const booking = await updateStaffBooking(12, { partySize: 4, description: null, allergenIds: [1] })

    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/bookings/12')
    expect(options.method).toBe('PATCH')
    expect(JSON.parse(options.body)).toEqual({ partySize: 4, description: null, allergenIds: [1] })
    expect(booking).toEqual(updated)
  })

  it('updateStaffBooking throws ApiError with the backend message when the seats are not enough (409)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(fakeResponse(409, { error: 'Not enough available seats for this time slot' })),
    )

    const error = await updateStaffBooking(12, { partySize: 12 }).catch((e) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(409)
    expect(error.message).toContain('Not enough available seats')
  })

  it('createStaffBooking sends POST /api/v1/staff/bookings with the hiker, slot and party', async () => {
    const result = {
      status: 'PLACED',
      userId: 7,
      slotId: 3,
      partySize: 4,
      reservations: [{ reservationId: 1, tableId: 3, seats: 4 }],
    }
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(201, result))
    vi.stubGlobal('fetch', fetchMock)

    const booking = await createStaffBooking({ hikerId: 7, slotId: 3, partySize: 4 })

    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/staff/bookings')
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({ hikerId: 7, slotId: 3, partySize: 4 })
    expect(booking).toEqual(result)
  })

  it('createBooking sends POST /api/v1/bookings with slotId and partySize', async () => {
    const result = {
      status: 'PLACED',
      userId: 2,
      slotId: 3,
      partySize: 4,
      reservations: [{ reservationId: 1, tableId: 3, seats: 4 }],
    }
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(201, result))
    vi.stubGlobal('fetch', fetchMock)

    const booking = await createBooking(3, 4)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/bookings')
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({ slotId: 3, partySize: 4 })
    expect(booking).toEqual(result)
  })

  it('createBooking throws ApiError with status and backend message on 409', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(fakeResponse(409, { error: 'Not enough seats' })),
    )

    const error = await createBooking(3, 30).catch((e) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(409)
    expect(error.message).toBe('Not enough seats')
  })

  it('createBooking sends allergenIds and a trimmed description when given', async () => {
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(201, { status: 'PLACED' }))
    vi.stubGlobal('fetch', fetchMock)

    await createBooking(3, 2, { allergenIds: [9, 14], description: '  one vegetarian  ' })

    const [, options] = fetchMock.mock.calls[0]
    expect(JSON.parse(options.body)).toEqual({
      slotId: 3,
      partySize: 2,
      allergenIds: [9, 14],
      description: 'one vegetarian',
    })
  })

  it('createBooking leaves out empty allergens and blank description', async () => {
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(201, { status: 'PLACED' }))
    vi.stubGlobal('fetch', fetchMock)

    await createBooking(3, 2, { allergenIds: [], description: '   ' })

    const [, options] = fetchMock.mock.calls[0]
    expect(JSON.parse(options.body)).toEqual({ slotId: 3, partySize: 2 })
  })

  it('changeBooking sends PATCH /api/v1/bookings/:id with only the changed fields', async () => {
    const result = {
      bookingId: 12,
      status: 'PLACED',
      userId: 2,
      slotId: 16,
      partySize: 4,
      reservations: [{ reservationId: 12, tableId: 3, seats: 4 }],
    }
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(200, result))
    vi.stubGlobal('fetch', fetchMock)

    const changed = await changeBooking(12, { slotId: 16, partySize: 4 })

    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/bookings/12')
    expect(options.method).toBe('PATCH')
    expect(JSON.parse(options.body)).toEqual({ slotId: 16, partySize: 4 })
    expect(changed).toEqual(result)
  })

  it('changeBooking throws ApiError when the change window has expired', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        fakeResponse(409, { error: 'Changes require at least 48 hours before the original slot' }),
      ),
    )

    const error = await changeBooking(12, { partySize: 3 }).catch((e) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(409)
    expect(error.message).toContain('48 hours')
  })

  it('cancelBooking sends DELETE /api/v1/bookings/:id', async () => {
    const result = { id: 12, status: 'CANCELED' }
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse(200, result))
    vi.stubGlobal('fetch', fetchMock)

    const canceled = await cancelBooking(12)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/bookings/12')
    expect(options.method).toBe('DELETE')
    expect(options.headers).toEqual({})
    expect(canceled).toEqual(result)
  })

  it('cancelBooking throws ApiError when booking cannot be canceled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        fakeResponse(409, { error: 'Time slot has already started' }),
      ),
    )

    const error = await cancelBooking(12).catch((e) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(409)
    expect(error.message).toContain('Time slot has already started')
  })
})
