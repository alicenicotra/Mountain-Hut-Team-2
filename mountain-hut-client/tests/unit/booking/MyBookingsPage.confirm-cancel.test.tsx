import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MyBookingsPage from '../../../src/booking/pages/MyBookingsPage.tsx'
import { cancelBooking, getMyBookings } from '../../../src/booking/api/bookings-api.ts'
import { getTables } from '../../../src/slots/api/slots-api.ts'
import type { MyBooking } from '../../../src/booking/types/booking.ts'

// MH-269: the page also loads the waiting list; empty here
vi.mock('../../../src/booking/api/waiting-list-api.ts', () => ({
  getMyWaitingList: vi.fn().mockResolvedValue([]),
}))

vi.mock('../../../src/booking/api/bookings-api.ts', () => ({
  getMyBookings: vi.fn(),
  cancelBooking: vi.fn(),
}))

vi.mock('../../../src/slots/api/slots-api.ts', () => ({
  getTables: vi.fn(),
}))

// a booking 5 days from now, so it is upcoming and still has a Delete button
function upcomingBooking(overrides: Partial<MyBooking> = {}): MyBooking {
  const day = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)
  const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
  return {
    id: 7,
    date,
    slotId: 2,
    from: '19:00',
    to: '21:00',
    partySize: 3,
    status: 'PLACED',
    createdAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    reservations: [{ reservationId: 1, tableId: 1, seats: 3 }],
    ...overrides,
  }
}

function renderPage() {
  render(
    <MemoryRouter>
      <MyBookingsPage />
    </MemoryRouter>,
  )
}

describe('MyBookingsPage — confirm before deleting a booking (MH-180)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getTables).mockResolvedValue([{ id: 1, code: 'T1', seats: 4 }])
  })

  it('asks for confirmation and shows which booking will be deleted, without calling the API', async () => {
    const user = userEvent.setup()
    vi.mocked(getMyBookings).mockResolvedValue([upcomingBooking()])
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Delete' }))

    const dialog = screen.getByRole('alertdialog', { name: 'Delete this booking?' })
    expect(dialog).toHaveTextContent('19:00–21:00 · 3 people')
    expect(dialog).toHaveTextContent('this cannot be undone')
    expect(cancelBooking).not.toHaveBeenCalled()
  })

  it('keeps the booking when the hiker chooses Keep booking', async () => {
    const user = userEvent.setup()
    vi.mocked(getMyBookings).mockResolvedValue([upcomingBooking()])
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await user.click(screen.getByRole('button', { name: 'Keep booking' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(cancelBooking).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('keeps the booking when the hiker presses Escape', async () => {
    const user = userEvent.setup()
    vi.mocked(getMyBookings).mockResolvedValue([upcomingBooking()])
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(cancelBooking).not.toHaveBeenCalled()
  })

  it('deletes exactly the chosen booking after confirmation', async () => {
    const user = userEvent.setup()
    const first = upcomingBooking({ id: 7, from: '12:00', to: '14:00', partySize: 1 })
    const second = upcomingBooking({ id: 8 })
    vi.mocked(getMyBookings)
      .mockResolvedValueOnce([first, second])
      .mockResolvedValueOnce([first, { ...second, status: 'CANCELED' }])
    vi.mocked(cancelBooking).mockResolvedValue({ id: 8, status: 'CANCELED' })
    renderPage()

    const deleteButtons = await screen.findAllByRole('button', { name: 'Delete' })
    await user.click(deleteButtons[1]) // the 19:00 booking, listed after the 12:00 one

    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent('19:00–21:00 · 3 people')
    await user.click(within(dialog).getByRole('button', { name: 'Yes, delete booking' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Your booking has been cancelled.')
    })
    expect(cancelBooking).toHaveBeenCalledExactlyOnceWith(8)
  })

  it('uses "person" for a booking of one', async () => {
    const user = userEvent.setup()
    vi.mocked(getMyBookings).mockResolvedValue([upcomingBooking({ partySize: 1 })])
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('1 person.')
  })
})
