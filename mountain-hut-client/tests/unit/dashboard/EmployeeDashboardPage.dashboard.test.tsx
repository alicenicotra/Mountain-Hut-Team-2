import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EmployeeDashboardPage from '../../../src/dashboard/pages/EmployeeDashboardPage.tsx'
import { getOccupancy } from '../../../src/dashboard/api/occupancy-api.ts'
import type { OccupancySlot } from '../../../src/dashboard/types/occupancy.ts'

vi.mock('../../../src/dashboard/api/occupancy-api.ts', () => ({
  getOccupancy: vi.fn(),
}))

function slot(
  id: number,
  date: string,
  from: string,
  to: string,
  tables: [string, number, number][],
  menus: OccupancySlot["menus"] = [],
): OccupancySlot {
  return {
    id,
    date,
    from,
    to,
    totalSeats: tables.reduce((sum, [, seats]) => sum + seats, 0),
    tables: tables.map(([code, seats, booked], i) => ({ id: id * 10 + i, code, seats, booked })),
    menus,
  }
}

// "Today" is Tuesday 15 December 2026
const SLOTS: OccupancySlot[] = [
  slot(1, '2026-11-30', '12:00', '14:00', [['T1', 2, 2]]), // shown in the grid, but in November
  slot(2, '2026-12-15', '12:00', '14:00', [['T1', 2, 2], ['T3', 4, 2]], [{ id: 9, name: 'Hut Lunch', type: 'TEMPLATE' }]),
  slot(3, '2026-12-15', '19:00', '21:00', [['T2', 2, 0]]),
  slot(4, '2026-12-16', '12:00', '14:00', [['T1', 2, 2]]),
  slot(5, '2026-12-17', '12:00', '14:00', [['T1', 2, 0]]),
]

// Node and browsers differ on the comma after the weekday ("Tuesday, 15 December 2026")
function dayName(text: string, exact = false): RegExp {
  const [weekday, ...rest] = text.split(' ')
  return new RegExp(`^${weekday},? ${rest.join(' ')}${exact ? '$' : ''}`)
}

// Accessible name of every calendar day: "<weekday> <day> <month> <year>: ..."
const ANY_DAY = /^\w+,? \d+ \w+ \d{4}:/

const day = (label: string) => screen.getByRole('button', { name: dayName(label) })

function renderPage() {
  return render(
    <MemoryRouter>
      <EmployeeDashboardPage />
    </MemoryRouter>,
  )
}

// Story MH-12: the staff dashboard shows booked and remaining seats of every slot
describe('EmployeeDashboardPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 15, 10, 0))
    vi.mocked(getOccupancy).mockReset()
    vi.mocked(getOccupancy).mockResolvedValue(SLOTS)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('loads the whole month grid with one request and shows the status of every day', async () => {
    renderPage()

    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument()
    expect(getOccupancy).toHaveBeenCalledExactlyOnceWith('2026-11-30', '2027-01-03')

    expect(
      await screen.findByRole('button', {
        name: dayName('Tuesday 15 December 2026: Partly booked, 2 slots, 4 of 8 seats booked', true),
      }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(day('Wednesday 16 December 2026: Full, 1 slot, 2 of 2 seats booked')).toBeInTheDocument()
    expect(day('Thursday 17 December 2026: No bookings yet, 1 slot, 0 of 2 seats booked')).toBeInTheDocument()
    expect(day('Friday 18 December 2026: No slots')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: ANY_DAY })).toHaveLength(35)

    // the days of November around the grid are not counted in the month total
    expect(
      screen.getByText((_, element) => element?.tagName === 'P' && element.textContent === 'This month: 6 of 12 seats booked'),
    ).toBeInTheDocument()
  })

  it('shows the slots of the selected day with booked and available seats', async () => {
    renderPage()
    const details = screen.getByRole('region', { name: 'Selected day' })

    const slots = await within(details).findByRole('list', { name: 'Slots of the day' })
    expect(within(details).getByRole('heading', { name: dayName('Tuesday 15 December 2026', true) })).toBeInTheDocument()
    expect(within(details).getByText('4 of 8 seats booked in 2 slots')).toBeInTheDocument()

    const lunch = within(slots).getAllByRole('listitem').find((item) => item.textContent?.includes('12:00–14:00'))!
    expect(within(lunch).getByRole('meter', { name: '4 of 6 seats booked' })).toBeInTheDocument()
    expect(within(lunch).getByText('4 booked')).toBeInTheDocument()
    expect(within(lunch).getByText('2 available')).toBeInTheDocument()
    expect(within(lunch).getByText('T1 · 2/2 booked')).toBeInTheDocument()
    expect(within(lunch).getByText('T3 · 2/4 booked')).toBeInTheDocument()
    const occupancy = within(lunch).getByRole('meter', { name: '4 of 6 seats booked' })
    const manageMenus = within(lunch).getByRole('link', { name: 'Manage slot menus' })
    expect(manageMenus)
      .toHaveAttribute('href', '/employee/slots/2/menus')
    expect(occupancy.compareDocumentPosition(manageMenus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('changes the details when another day is clicked', async () => {
    const user = userEvent.setup()
    renderPage()
    const details = screen.getByRole('region', { name: 'Selected day' })
    await screen.findByRole('list', { name: 'Slots of the day' })

    await user.click(day('Friday 18 December 2026'))
    expect(day('Friday 18 December 2026')).toHaveAttribute('aria-pressed', 'true')
    expect(within(details).getByRole('heading', { name: dayName('Friday 18 December 2026', true) })).toBeInTheDocument()
    expect(within(details).getByText('No slots on this day')).toBeInTheDocument()
    expect(within(details).getByRole('link', { name: 'Create a new slot for this day' }))
      .toHaveAttribute('href', '/employee/slots?date=2026-12-18')

    // MH-274: also on a day that already has slots
    await user.click(day('Wednesday 16 December 2026'))
    expect(within(details).getByText('T1 · 2/2 booked')).toBeInTheDocument()
    expect(within(details).getByRole('link', { name: 'Create a new slot for this day' }))
      .toHaveAttribute('href', '/employee/slots?date=2026-12-16')
  })

  it('moves to the next and previous months and back to today', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('list', { name: 'Slots of the day' })

    await user.click(screen.getByRole('button', { name: 'Next month' }))
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeInTheDocument()
    expect(getOccupancy).toHaveBeenLastCalledWith('2026-12-28', '2027-01-31')
    expect(await screen.findByRole('button', { name: dayName('Friday 1 January 2027') })).toHaveAttribute('aria-pressed', 'true')

    // back on the current month, today is selected again
    await user.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: dayName('Tuesday 15 December 2026: Partly booked') }))
      .toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByRole('heading', { name: 'November 2026' })).toBeInTheDocument()
    // November ends on Monday 30, so its grid reaches Sunday 6 December
    expect(getOccupancy).toHaveBeenLastCalledWith('2026-10-26', '2026-12-06')

    await user.click(screen.getByRole('button', { name: 'Today' }))
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: dayName('Tuesday 15 December 2026: Partly booked') }))
      .toHaveAttribute('aria-pressed', 'true')
  })

  // MH-274
  it('moves with the arrow keys and goes back to today with T', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('list', { name: 'Slots of the day' })
    expect(screen.getByText(/previous or next month/)).toBeInTheDocument()

    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeInTheDocument()
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('heading', { name: 'November 2026' })).toBeInTheDocument()
    await user.keyboard('t')
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Week' }))
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('heading', { name: '21 Dec – 27 Dec 2026' })).toBeInTheDocument()
    expect(screen.getByText(/previous or next week/)).toBeInTheDocument()
  })

  it('ignores the shortcuts with a modifier key', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('list', { name: 'Slots of the day' })

    await user.keyboard('{Control>}{ArrowRight}{/Control}{Alt>}t{/Alt}')
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument()
  })

  it('switches to the week view, with every slot of each day', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('list', { name: 'Slots of the day' })

    await user.click(screen.getByRole('button', { name: 'Week' }))
    expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('heading', { name: '14 Dec – 20 Dec 2026' })).toBeInTheDocument()
    expect(getOccupancy).toHaveBeenLastCalledWith('2026-12-14', '2026-12-20')

    const tuesday = await screen.findByRole('button', { name: dayName('Tuesday 15 December 2026: Partly booked') })
    expect(within(tuesday).getByText('12:00–14:00')).toBeInTheDocument()
    expect(within(tuesday).getByText('4/6 booked')).toBeInTheDocument()
    expect(within(tuesday).getByText('19:00–21:00')).toBeInTheDocument()
    expect(within(tuesday).getByText('0/2 booked')).toBeInTheDocument()
    expect(within(day('Friday 18 December 2026')).getByText('No slots')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: ANY_DAY })).toHaveLength(7)

    await user.click(screen.getByRole('button', { name: 'Next week' }))
    expect(screen.getByRole('heading', { name: '21 Dec – 27 Dec 2026' })).toBeInTheDocument()
    expect(getOccupancy).toHaveBeenLastCalledWith('2026-12-21', '2026-12-27')
  })

  it('on error shows no occupancy at all, then loads again on request', async () => {
    const user = userEvent.setup()
    vi.mocked(getOccupancy).mockRejectedValueOnce(new Error('Network down'))
    renderPage()

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the slots: Network down')

    // The slots are unknown, not missing: nothing may say "No slots" (review of PR #92)
    expect(screen.queryAllByRole('button', { name: /No slots/ })).toHaveLength(0)
    expect(screen.getAllByRole('button', { name: /: occupancy not available$/ })).toHaveLength(35)
    const details = screen.getByRole('region', { name: 'Selected day' })
    expect(within(details).getByText('Occupancy not available')).toBeInTheDocument()
    expect(within(details).queryByText('No slots on this day')).not.toBeInTheDocument()
    expect(within(details).queryByRole('link', { name: 'Create a new slot for this day' })).not.toBeInTheDocument()
    expect(screen.queryByText(/This month:/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(getOccupancy).toHaveBeenCalledTimes(2)
    expect(await screen.findByRole('list', { name: 'Slots of the day' })).toBeInTheDocument()
    expect(day('Friday 18 December 2026: No slots')).toBeInTheDocument()
  })

  it('on error the week view does not say "No slots" either', async () => {
    const user = userEvent.setup()
    vi.mocked(getOccupancy).mockRejectedValue(new Error('Network down'))
    renderPage()
    await screen.findByRole('alert')

    await user.click(screen.getByRole('button', { name: 'Week' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(within(day('Friday 18 December 2026')).queryByText('No slots')).not.toBeInTheDocument()
    expect(screen.queryAllByRole('button', { name: /No slots/ })).toHaveLength(0)
  })

  it('refreshes the period, keeping the current data until the new one arrives', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('list', { name: 'Slots of the day' })
    expect(screen.getByText('Updated at 10:00')).toBeInTheDocument()

    // Five minutes later a hiker has booked the last seats of the 17th
    let answer!: (slots: OccupancySlot[]) => void
    vi.mocked(getOccupancy).mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    vi.setSystemTime(new Date(2026, 11, 15, 10, 5))
    await user.click(screen.getByRole('button', { name: 'Refresh occupancy' }))

    expect(getOccupancy).toHaveBeenCalledTimes(2)
    expect(getOccupancy).toHaveBeenLastCalledWith('2026-11-30', '2027-01-03')
    expect(screen.getByRole('button', { name: 'Refresh occupancy' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Refresh occupancy' })).toHaveTextContent('Refreshing…')
    // no loading placeholders: the old data stays on screen
    expect(day('Thursday 17 December 2026: No bookings yet')).toBeInTheDocument()

    answer(SLOTS.map((s) => (s.id === 5 ? slot(5, '2026-12-17', '12:00', '14:00', [['T1', 2, 2]]) : s)))

    expect(await screen.findByRole('button', { name: dayName('Thursday 17 December 2026: Full') })).toBeInTheDocument()
    expect(screen.getByText('Updated at 10:05')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh occupancy' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Refresh occupancy' })).toHaveTextContent('Refresh')
  })

  it('a failed refresh shows the error instead of the old data', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('list', { name: 'Slots of the day' })

    vi.mocked(getOccupancy).mockRejectedValueOnce(new Error('Network down'))
    await user.click(screen.getByRole('button', { name: 'Refresh occupancy' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Network down')
    expect(screen.queryAllByRole('button', { name: /Partly booked|No slots/ })).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Refresh occupancy' })).toBeEnabled()
  })

  it('links to the other staff pages', () => {
    renderPage()
    const shortcuts = screen.getByRole('navigation', { name: 'Shortcuts' })
    expect(within(shortcuts).getByRole('link', { name: /Manage slots/ })).toHaveAttribute('href', '/employee/slots')
    expect(within(shortcuts).getByRole('link', { name: /Manage menus/ })).toHaveAttribute('href', '/employee/menus')
    // MH-249: the reservations page opens on the picked day, today at first
    expect(within(shortcuts).getByRole('link', { name: /Manage reservations/ })).toHaveAttribute(
      'href',
      '/employee/reservations?date=2026-12-15',
    )
  })

  it('opens Manage reservations on the day picked in the calendar', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('list', { name: 'Slots of the day' })

    await user.click(day('Friday 18 December 2026'))

    const shortcuts = screen.getByRole('navigation', { name: 'Shortcuts' })
    expect(within(shortcuts).getByRole('link', { name: /Manage reservations/ })).toHaveAttribute(
      'href',
      '/employee/reservations?date=2026-12-18',
    )
  })
})
