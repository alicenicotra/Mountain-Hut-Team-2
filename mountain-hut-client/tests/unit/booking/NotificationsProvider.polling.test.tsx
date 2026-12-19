import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../../../src/auth/context/auth-context.ts'
import type { User } from '../../../src/auth/types/auth.ts'
import {
  listReservationNotifications,
  markReservationNotificationRead,
} from '../../../src/booking/api/bookings-api.ts'
import { NotificationsProvider } from '../../../src/booking/notifications/NotificationsProvider.tsx'
import { useNotifications } from '../../../src/booking/notifications/useNotifications.ts'
import { authValue, fakeUser, notification } from './notification-fixtures.ts'

vi.mock('../../../src/booking/api/bookings-api.ts', () => ({
  listReservationNotifications: vi.fn(),
  markReservationNotificationRead: vi.fn(),
}))

function Probe() {
  const { unreadCount, markRead } = useNotifications()
  return (
    <>
      <p data-testid="count">{unreadCount}</p>
      <button type="button" onClick={() => void markRead(1)}>
        read
      </button>
    </>
  )
}

function ui(user: User | null) {
  return (
    <AuthContext.Provider value={authValue(user)}>
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>
    </AuthContext.Provider>
  )
}

let hidden = false
const flush = () => act(async () => {})

describe('NotificationsProvider (MH-245)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    hidden = false
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    vi.mocked(listReservationNotifications).mockResolvedValue([notification({ id: 1 }), notification({ id: 2 })])
    vi.mocked(markReservationNotificationRead).mockResolvedValue({ id: 1, read: true })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('loads notifications for a hiker right away', async () => {
    render(ui(fakeUser('HIKER')))
    await flush()
    expect(listReservationNotifications).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('count')).toHaveTextContent('2')
  })

  it('polls every 60 seconds', async () => {
    render(ui(fakeUser('HIKER')))
    await flush()
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(listReservationNotifications).toHaveBeenCalledTimes(2)
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(listReservationNotifications).toHaveBeenCalledTimes(3)
  })

  it.each([null, fakeUser('EMPLOYEE'), fakeUser('WARDEN')])('loads nothing for %o', async (user) => {
    render(ui(user))
    await flush()
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    expect(listReservationNotifications).not.toHaveBeenCalled()
    expect(screen.getByTestId('count')).toHaveTextContent('0')
  })

  it('stops polling while the tab is hidden and reloads when it is visible again', async () => {
    render(ui(fakeUser('HIKER')))
    await flush()

    hidden = true
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await act(() => vi.advanceTimersByTimeAsync(180_000))
    expect(listReservationNotifications).toHaveBeenCalledTimes(1)

    hidden = false
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await flush()
    expect(listReservationNotifications).toHaveBeenCalledTimes(2)
  })

  it('clears the list and stops polling on logout', async () => {
    const { rerender } = render(ui(fakeUser('HIKER')))
    await flush()
    expect(screen.getByTestId('count')).toHaveTextContent('2')

    rerender(ui(null))
    await flush()
    expect(screen.getByTestId('count')).toHaveTextContent('0')
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    expect(listReservationNotifications).toHaveBeenCalledTimes(1)
  })

  it('marks as read optimistically and calls the API', async () => {
    render(ui(fakeUser('HIKER')))
    await flush()
    act(() => {
      screen.getByRole('button', { name: 'read' }).click()
    })
    expect(screen.getByTestId('count')).toHaveTextContent('1')
    await flush()
    expect(markReservationNotificationRead).toHaveBeenCalledWith(1)
  })

  it('gets the real state back with the next poll when marking as read fails', async () => {
    vi.mocked(markReservationNotificationRead).mockRejectedValue(new Error('offline'))
    render(ui(fakeUser('HIKER')))
    await flush()
    act(() => {
      screen.getByRole('button', { name: 'read' }).click()
    })
    await flush()
    // no immediate reload: it would make My bookings retry in a loop
    expect(listReservationNotifications).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('count')).toHaveTextContent('1')

    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(listReservationNotifications).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('count')).toHaveTextContent('2')
  })
})
