import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  acceptOffer,
  declineOffer,
  getMyWaitingList,
  joinWaitingList,
  withdrawFromWaitingList,
} from '../../../src/booking/api/waiting-list-api.ts'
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

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(fakeResponse(status, body))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const ENTRY = {
  id: 7,
  slotId: 15,
  date: '2026-12-18',
  from: '12:00',
  to: '14:00',
  partySize: 4,
  status: 'WAITING',
  offerExpiresAt: null,
  createdAt: '2026-12-14T10:00:00.000Z',
}

// the answer to a join (backend PR #138): the stored request, with no date or times
const JOINED = {
  id: 7,
  userId: 1,
  slotId: 15,
  partySize: 4,
  description: null,
  allergenIds: [],
  status: 'WAITING',
  offerExpiresAt: null,
  allocation: [],
  createdAt: '2026-12-14T10:00:00.000Z',
}

// MH-269 (story MH-16): the client side of the waiting list API
describe('waiting list API', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('joins with POST /waiting-list, sending only what was filled in', async () => {
    const fetchMock = stubFetch(201, JOINED)

    await expect(joinWaitingList(15, 4)).resolves.toEqual(JOINED)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/waiting-list')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ slotId: 15, partySize: 4 })
  })

  it('sends the requirements like a booking, trimmed', async () => {
    const fetchMock = stubFetch(201, JOINED)

    await joinWaitingList(15, 4, { description: '  high chair  ', allergenIds: [1, 3] })

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      slotId: 15,
      partySize: 4,
      allergenIds: [1, 3],
      description: 'high chair',
    })
  })

  it('leaves out empty requirements', async () => {
    const fetchMock = stubFetch(201, JOINED)

    await joinWaitingList(15, 4, { description: '   ', allergenIds: [] })

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ slotId: 15, partySize: 4 })
  })

  it('reports why joining was refused', async () => {
    stubFetch(409, { error: 'You are already on the waiting list of this slot' })

    const error = await joinWaitingList(15, 4).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 409, message: 'You are already on the waiting list of this slot' })
  })

  it('lists the hiker requests with GET /waiting-list/mine', async () => {
    const fetchMock = stubFetch(200, [ENTRY])

    await expect(getMyWaitingList()).resolves.toEqual([ENTRY])
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/waiting-list/mine')
  })

  it.each([
    ['withdraws', () => withdrawFromWaitingList(7), 'DELETE', '/api/v1/waiting-list/7', { id: 7, status: 'WITHDRAWN' }],
    ['accepts an offer', () => acceptOffer(7), 'POST', '/api/v1/waiting-list/7/accept', { status: 'PLACED', slotId: 15 }],
    ['declines an offer', () => declineOffer(7), 'POST', '/api/v1/waiting-list/7/decline', { id: 7, status: 'DECLINED' }],
  ])('%s without a JSON body', async (_, call, method, url, answer) => {
    const fetchMock = stubFetch(200, answer)

    await expect(call()).resolves.toEqual(answer)

    const [calledUrl, init] = fetchMock.mock.calls[0]
    expect(calledUrl).toBe(url)
    expect(init.method).toBe(method)
    expect(init.body).toBeUndefined()
    // the backend refuses "application/json" with an empty body
    expect(init.headers).toEqual({})
  })
})
