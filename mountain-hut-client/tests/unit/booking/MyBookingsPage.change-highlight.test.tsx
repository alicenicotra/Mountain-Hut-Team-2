import { act, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MyBookingsPage from '../../../src/booking/pages/MyBookingsPage.tsx'
import {
  getMyBookings,
  listReservationNotifications,
  markReservationNotificationRead,
} from '../../../src/booking/api/bookings-api.ts'
import { getTables } from '../../../src/slots/api/slots-api.ts'
import { AuthContext } from '../../../src/auth/context/auth-context.ts'
import { NotificationsProvider } from '../../../src/booking/notifications/NotificationsProvider.tsx'
import { useNotifications } from '../../../src/booking/notifications/useNotifications.ts'
import type { MyBooking } from '../../../src/booking/types/booking.ts'
import { authValue, fakeUser, notification } from './notification-fixtures.ts'

vi.mock('../../../src/booking/api/bookings-api.ts', () => ({
  getMyBookings: vi.fn(),
  cancelBooking: vi.fn(),
  listReservationNotifications: vi.fn(),
  markReservationNotificationRead: vi.fn(),
}))

vi.mock('../../../src/slots/api/slots-api.ts', () => ({
  getTables: vi.fn(),
}))

vi.mock('../../../src/booking/api/waiting-list-api.ts', () => ({
  getMyWaitingList: vi.fn(async () => []),
}))

function booking(overrides: Partial<MyBooking> = {}): MyBooking {
  const day = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)
  const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
  return {
    id: 7,
    date,
    slotId: 2,
    from: '13:00',
    to: '15:00',
    partySize: 3,
    status: 'PLACED',
    createdAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    reservations: [{ reservationId: 7, tableId: 1, seats: 3 }],
    ...overrides,
  }
}

// stands in for the navbar badge; a click stands in for the next poll
function UnreadCount() {
  const { unreadCount, refresh } = useNotifications()
  return (
    <button data-testid="unread" onClick={() => void refresh()}>
      {unreadCount}
    </button>
  )
}

function renderPage() {
  render(
    <AuthContext.Provider value={authValue(fakeUser('HIKER'))}>
      <NotificationsProvider>
        <MemoryRouter>
          <UnreadCount />
          <MyBookingsPage />
        </MemoryRouter>
      </NotificationsProvider>
    </AuthContext.Provider>,
  )
}

const cardOf = (text: string) => screen.getByText(text).closest('li') as HTMLElement

describe('MyBookingsPage — reservation changes (MH-245)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getTables).mockResolvedValue([{ id: 1, code: 'T1', seats: 4 }])
    vi.mocked(markReservationNotificationRead).mockResolvedValue({ id: 1, read: true })
  })

  it('marks a changed booking and shows old → new values', async () => {
    vi.mocked(getMyBookings).mockResolvedValue([booking()])
    vi.mocked(listReservationNotifications).mockResolvedValue([
      notification({
        changes: [
          { field: 'timeSlot', before: '12:00–14:00', after: '13:00–15:00' },
          { field: 'partySize', before: '2', after: '3' },
        ],
        reason: 'Big group arriving',
      }),
    ])
    renderPage()

    const card = (await screen.findByText('Changed')).closest('li') as HTMLElement
    expect(within(card).getByText('The hut staff changed this booking:')).toBeInTheDocument()
    expect(within(card).getByText('12:00–14:00').tagName).toBe('DEL')
    expect(within(card).getByText('13:00–15:00').tagName).toBe('INS')
    expect(within(card).getByText('Party size:')).toBeInTheDocument()
    expect(within(card).getByText('Reason: Big group arriving')).toBeInTheDocument()
  })

  it('marks the notification as read and the unread count goes down, keeping the highlight', async () => {
    vi.mocked(getMyBookings).mockResolvedValue([booking()])
    vi.mocked(listReservationNotifications).mockResolvedValue([notification({ id: 1 })])
    renderPage()

    await screen.findByText('Changed')
    await waitFor(() => expect(markReservationNotificationRead).toHaveBeenCalledWith(1))
    expect(markReservationNotificationRead).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByTestId('unread')).toHaveTextContent('0'))
    expect(screen.getByText('Changed')).toBeInTheDocument()
  })

  it('does not retry in a loop when marking as read fails, only after the next poll', async () => {
    vi.mocked(getMyBookings).mockResolvedValue([booking()])
    vi.mocked(listReservationNotifications).mockResolvedValue([notification({ id: 1 })])
    vi.mocked(markReservationNotificationRead).mockRejectedValue(new Error('offline'))
    renderPage()

    await screen.findByText('Changed')
    await act(() => new Promise((resolve) => setTimeout(resolve, 100))) // time for a loop to show up
    expect(markReservationNotificationRead).toHaveBeenCalledTimes(1)
    expect(listReservationNotifications).toHaveBeenCalledTimes(1)

    await act(async () => screen.getByTestId('unread').click())
    await waitFor(() => expect(markReservationNotificationRead).toHaveBeenCalledTimes(2))
    expect(screen.getByText('Changed')).toBeInTheDocument()
  })

  it('loads the bookings again when a change arrives while the page is open', async () => {
    vi.mocked(getMyBookings).mockResolvedValue([booking({ partySize: 2 })])
    vi.mocked(listReservationNotifications).mockResolvedValue([])
    renderPage()
    await screen.findByText(/13:00–15:00 · 2 people/)
    expect(getMyBookings).toHaveBeenCalledTimes(1)

    // the staff change the party size; the next poll brings the notification
    vi.mocked(getMyBookings).mockResolvedValue([booking({ partySize: 4 })])
    vi.mocked(listReservationNotifications).mockResolvedValue([
      notification({ changes: [{ field: 'partySize', before: '2', after: '4' }] }),
    ])
    await act(async () => screen.getByTestId('unread').click())

    expect(await screen.findByText(/13:00–15:00 · 4 people/)).toBeInTheDocument()
    expect(screen.getByText('Changed')).toBeInTheDocument()
    expect(getMyBookings).toHaveBeenCalledTimes(2)
  })

  it('labels a booking cancelled by staff', async () => {
    vi.mocked(getMyBookings).mockResolvedValue([booking({ status: 'CANCELED' })])
    vi.mocked(listReservationNotifications).mockResolvedValue([notification({ type: 'CANCELLED', changes: [] })])
    renderPage()

    expect(await screen.findByText('Cancelled by staff')).toBeInTheDocument()
    expect(screen.getByText('The hut staff cancelled this booking.')).toBeInTheDocument()
  })

  it('leaves other bookings and read notifications alone', async () => {
    vi.mocked(getMyBookings).mockResolvedValue([booking(), booking({ id: 9, from: '19:00', to: '21:00', reservations: [] })])
    vi.mocked(listReservationNotifications).mockResolvedValue([notification({ id: 1, reservationId: 7, read: true })])
    renderPage()

    await screen.findByText(/19:00–21:00/)
    expect(cardOf('19:00–21:00 · 3 people')).toBeInTheDocument()
    expect(screen.queryByText('Changed')).not.toBeInTheDocument()
    expect(markReservationNotificationRead).not.toHaveBeenCalled()
  })
})
