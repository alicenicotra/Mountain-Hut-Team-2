import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import EmployeeSlotsPage from '../../../src/slots/pages/EmployeeSlotsPage.tsx'
import { getSlots, getTables } from '../../../src/slots/api/slots-api.ts'
import { getSlotMenus } from '../../../src/slots/api/slot-menus-api.ts'
import { shiftDate, todayString } from '../../../src/shared/utils/date.ts'
import type { TimeSlot } from '../../../src/slots/types/slot.ts'

// Only the calls to the backend are replaced: the page and its components are the real ones
vi.mock('../../../src/slots/api/slots-api.ts', () => ({
  getSlots: vi.fn(),
  getTables: vi.fn(),
  createSlot: vi.fn(),
  createTable: vi.fn(),
  copyWeek: vi.fn(),
}))

vi.mock('../../../src/slots/api/slot-menus-api.ts', () => ({
  getSlotMenus: vi.fn(),
}))

const TODAY = todayString() // the page opens on today

function slot(
  id: number,
  from: string,
  to: string,
  tables: [string, number, number][],
  menus: TimeSlot["menus"] = [],
): TimeSlot {
  return {
    id,
    date: TODAY,
    from,
    to,
    totalSeats: tables.reduce((sum, [, seats]) => sum + seats, 0),
    tables: tables.map(([code, seats, booked], i) => ({ id: id * 10 + i, code, seats, booked })),
    menus,
  }
}

const SLOTS: TimeSlot[] = [
  slot(1, '12:00', '14:00', [['T1', 2, 2], ['T2', 4, 2]], [{ id: 8, name: 'Hut Lunch', type: 'TEMPLATE' }]), // 4 of 6 booked
  slot(2, '19:00', '21:00', [['T3', 4, 4], ['T4', 2, 2]]), // full
  slot(3, '21:30', '22:30', []), // no tables
]

// The page reads ?date= from the URL, so it needs a router
function renderPage(url = '/employee/slots') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <EmployeeSlotsPage />
    </MemoryRouter>,
  )
}

// The card of one slot in "Slots of the day"
async function slotCard(time: string): Promise<HTMLElement> {
  const section = screen.getByRole('heading', { name: 'Slots of the day' }).closest('section')!
  return (await within(section).findByText(time)).closest('li')!
}

// Story MH-12 (task MH-121): staff see how full every slot of the day is
describe('EmployeeSlotsPage: booked slots', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getSlots).mockImplementation(async (date) => (date === TODAY ? SLOTS : []))
    vi.mocked(getTables).mockResolvedValue([])
    vi.mocked(getSlotMenus).mockResolvedValue([])
  })

  it('loads the slots of today', async () => {
    renderPage()
    await slotCard('12:00–14:00')
    expect(getSlots).toHaveBeenCalledWith(TODAY)
  })

  it('shows booked and available seats of a partly booked slot', async () => {
    renderPage()
    const card = await slotCard('12:00–14:00')

    const meter = within(card).getByRole('meter', { name: '4 of 6 seats booked' })
    expect(meter).toHaveAttribute('aria-valuenow', '4')
    expect(meter).toHaveAttribute('aria-valuemax', '6')
    expect(within(card).getByText('4 booked')).toBeInTheDocument()
    expect(within(card).getByText('2 available')).toBeInTheDocument()
  })

  it('shows the booked seats of every table of the slot', async () => {
    renderPage()
    const card = await slotCard('12:00–14:00')

    expect(within(card).getByLabelText('T1: 2 of 2 seats booked')).toHaveTextContent('T1 · 2/2')
    expect(within(card).getByLabelText('T2: 2 of 4 seats booked')).toHaveTextContent('T2 · 2/4')
  })

  it('shows a menu management link scoped to that slot below its occupancy bar', async () => {
    renderPage()
    const card = await slotCard('12:00–14:00')

    const occupancy = within(card).getByRole('meter', { name: '4 of 6 seats booked' })
    const manageMenus = within(card).getByRole('link', { name: 'Manage slot menus' })
    expect(manageMenus)
      .toHaveAttribute('href', `/employee/slots/1/menus?date=${TODAY}&from=12%3A00&to=14%3A00`)
    expect(occupancy.compareDocumentPosition(manageMenus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows a full slot with no seats available', async () => {
    renderPage()
    const card = await slotCard('19:00–21:00')

    expect(within(card).getByRole('meter', { name: '6 of 6 seats booked' })).toHaveAttribute('aria-valuenow', '6')
    expect(within(card).getByText('6 booked')).toBeInTheDocument()
    expect(within(card).getByText('0 available')).toBeInTheDocument()
  })

  it('shows an empty bar for a slot without tables', async () => {
    renderPage()
    const card = await slotCard('21:30–22:30')

    expect(within(card).queryByRole('meter')).not.toBeInTheDocument()
    expect(within(card).getByRole('img', { name: 'No seats' })).toBeInTheDocument()
    expect(within(card).getByText('No seats')).toBeInTheDocument()
    expect(within(card).getByText('0 seats')).toBeInTheDocument()
  })
})

// MH-274: the dashboard opens the page on a day, and the keyboard moves between days
describe('EmployeeSlotsPage: chosen day', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getSlots).mockResolvedValue([])
    vi.mocked(getTables).mockResolvedValue([])
    vi.mocked(getSlotMenus).mockResolvedValue([])
  })

  it('opens on the day given in the URL', async () => {
    renderPage('/employee/slots?date=2027-03-04')

    expect(screen.getByLabelText('Day')).toHaveValue('2027-03-04')
    await vi.waitFor(() => expect(getSlots).toHaveBeenCalledWith('2027-03-04'))
    expect(getSlots).not.toHaveBeenCalledWith(TODAY)
  })

  it.each(['2027-02-30', 'tomorrow', ''])('opens on today when the date in the URL is %j', (date) => {
    renderPage(`/employee/slots?date=${date}`)

    expect(screen.getByLabelText('Day')).toHaveValue(TODAY)
  })

  it('moves to the previous and next day with the arrow keys, and back to today with T', async () => {
    const user = userEvent.setup()
    renderPage()
    expect(screen.getByText(/previous or next day/)).toBeInTheDocument()

    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(screen.getByLabelText('Day')).toHaveValue(shiftDate(TODAY, 2))
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByLabelText('Day')).toHaveValue(shiftDate(TODAY, 1))
    await user.keyboard('T')
    expect(screen.getByLabelText('Day')).toHaveValue(TODAY)
  })

  it('does not move while typing in a field', async () => {
    const user = userEvent.setup()
    renderPage()

    const from = await screen.findByLabelText('Start')
    await user.click(from)
    await user.keyboard('{ArrowRight}t')
    expect(screen.getByLabelText('Day')).toHaveValue(TODAY)
  })
})
