import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import NotificationToast from '../../../src/booking/notifications/NotificationToast.tsx'
import type { ReservationNotification } from '../../../src/booking/types/booking.ts'
import { fakeUser, notification, notificationsValue } from './notification-fixtures.ts'
import { WithContexts } from './NotificationTestProviders.tsx'

function ui(list: ReservationNotification[], markRead = vi.fn(), path = '/') {
  return (
    <WithContexts user={fakeUser('HIKER')} notifications={notificationsValue(list, { markRead })}>
      <MemoryRouter initialEntries={[path]}>
        <NotificationToast />
        <Routes>
          <Route path="/" element={<p>Home page</p>} />
          <Route path="/my-bookings" element={<p>My bookings page</p>} />
        </Routes>
      </MemoryRouter>
    </WithContexts>
  )
}

describe('NotificationToast (MH-245)', () => {
  it('shows a non-modal dialog listing the changes', () => {
    render(ui([notification({ reason: 'Kitchen closed early' })]))
    const dialog = screen.getByRole('dialog', { name: 'Your reservation was changed' })
    expect(dialog).toHaveAttribute('aria-modal', 'false')
    expect(dialog).toHaveTextContent('Your reservation on Fri 18 Dec, 12:00–14:00 was moved to 13:00–15:00.')
    expect(dialog).toHaveTextContent('Reason: Kitchen closed early')
  })

  it('counts several updates in the title', () => {
    render(ui([notification({ id: 1 }), notification({ id: 2 })]))
    expect(screen.getByRole('dialog', { name: '2 reservation updates' })).toBeInTheDocument()
  })

  it('shows nothing when there is nothing unread', () => {
    render(ui([notification({ read: true })]))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('View goes to My bookings and closes the popup', async () => {
    const user = userEvent.setup()
    render(ui([notification()]))
    await user.click(screen.getByRole('button', { name: 'View' }))
    expect(screen.getByText('My bookings page')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('Dismiss closes it without marking anything as read', async () => {
    const user = userEvent.setup()
    const markRead = vi.fn()
    render(ui([notification()], markRead))
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(markRead).not.toHaveBeenCalled()
  })

  it('the close button and Escape close it too', async () => {
    const user = userEvent.setup()
    const { unmount } = render(ui([notification()]))
    await user.click(screen.getByRole('button', { name: 'Close notifications' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    unmount()

    const markRead = vi.fn()
    render(ui([notification()], markRead))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(markRead).not.toHaveBeenCalled()
  })

  it('stays closed after a poll with the same notifications, and reopens for a new one', async () => {
    const user = userEvent.setup()
    const markRead = vi.fn()
    const { rerender } = render(ui([notification({ id: 1 })], markRead))
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))

    rerender(ui([notification({ id: 1 })], markRead))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    rerender(ui([notification({ id: 1 }), notification({ id: 2 })], markRead))
    expect(screen.getByRole('dialog', { name: '2 reservation updates' })).toBeInTheDocument()
  })

  it('does not show on My bookings, where the changes are highlighted', () => {
    render(ui([notification()], vi.fn(), '/my-bookings'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
