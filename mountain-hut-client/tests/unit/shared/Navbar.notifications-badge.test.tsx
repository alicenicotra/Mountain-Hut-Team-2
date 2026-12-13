import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import Navbar from '../../../src/shared/components/Navbar'
import type { User } from '../../../src/auth/types/auth.ts'
import type { ReservationNotification } from '../../../src/booking/types/booking.ts'
import { fakeUser, notification, notificationsValue } from '../booking/notification-fixtures.ts'
import { WithContexts } from '../booking/NotificationTestProviders.tsx'

function renderNavbar(user: User | null, list: ReservationNotification[]) {
  render(
    <WithContexts user={user} notifications={notificationsValue(list)}>
      <MemoryRouter>
        <Navbar />
      </MemoryRouter>
    </WithContexts>,
  )
}

describe('Navbar notifications badge (MH-245)', () => {
  it('shows the unread count with an accessible label, linking to My bookings', () => {
    renderNavbar(fakeUser('HIKER'), [notification({ id: 1 }), notification({ id: 2 }), notification({ id: 3 })])
    // desktop + mobile copies
    const badges = screen.getAllByRole('link', { name: '3 unread notifications' })
    expect(badges.length).toBeGreaterThan(0)
    expect(badges[0]).toHaveAttribute('href', '/my-bookings')
    expect(badges[0]).toHaveTextContent('3')
  })

  it('uses the singular for one notification', () => {
    renderNavbar(fakeUser('HIKER'), [notification()])
    expect(screen.getAllByRole('link', { name: '1 unread notification' }).length).toBeGreaterThan(0)
  })

  it('ignores read notifications and hides when there are none unread', () => {
    renderNavbar(fakeUser('HIKER'), [notification({ read: true })])
    expect(screen.queryByRole('link', { name: /unread notification/ })).not.toBeInTheDocument()
  })

  it.each([null, fakeUser('EMPLOYEE'), fakeUser('WARDEN')])('shows nothing for %o', (user) => {
    renderNavbar(user, [notification()])
    expect(screen.queryByRole('link', { name: /unread notification/ })).not.toBeInTheDocument()
  })
})
