import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import EmployeeSlotsPage from '../../../src/slots/pages/EmployeeSlotsPage.tsx'
import { copyWeek, createSlot, createTable, getSlots, getTables } from '../../../src/slots/api/slots-api.ts'
import { getAvailableSlotMenus } from '../../../src/slots/api/slot-menus-api.ts'
import type { TimeSlot } from '../../../src/slots/types/slot.ts'

// Only the calls to the backend are replaced: the page and its forms are the real ones
vi.mock('../../../src/slots/api/slots-api.ts', () => ({
  getSlots: vi.fn(),
  getTables: vi.fn(),
  createSlot: vi.fn(),
  createTable: vi.fn(),
  copyWeek: vi.fn(),
}))
vi.mock('../../../src/slots/api/slot-menus-api.ts', () => ({ getAvailableSlotMenus: vi.fn() }))

const THURSDAY = '2099-01-15'
const NEXT_MONDAY = '2099-01-19'

const slot = (id: number, from: string, to: string, date = THURSDAY): TimeSlot => ({
  id,
  date,
  from,
  to,
  totalSeats: 4,
  tables: [{ id: 1, code: 'T1', seats: 4, booked: 0 }],
})

function renderPage() {
  render(
    <MemoryRouter initialEntries={[`/employee/slots?date=${THURSDAY}`]}>
      <EmployeeSlotsPage />
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const section = (title: string) => screen.getByRole('heading', { name: title }).closest('section')!
const slotsOfTheDay = () => within(section('Slots of the day'))
const shownTimes = () => slotsOfTheDay().getAllByText(/^\d\d:\d\d–\d\d:\d\d$/).map((el) => el.textContent)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getSlots).mockImplementation(async (date) => (date === THURSDAY ? [slot(1, '19:00', '21:00')] : []))
  vi.mocked(getTables).mockResolvedValue([{ id: 1, code: 'T1', seats: 4 }])
  vi.mocked(getAvailableSlotMenus).mockResolvedValue([])
})

describe('EmployeeSlotsPage: something cannot be loaded', () => {
  it('shows the error instead of an empty day when the slots fail', async () => {
    vi.mocked(getSlots).mockRejectedValue(new Error('Server not available'))
    renderPage()

    expect(await slotsOfTheDay().findByText('Error: Server not available')).toBeInTheDocument()
  })

  it('does not offer the new slot form without the tables', async () => {
    vi.mocked(getTables).mockRejectedValue(new Error('Tables not available'))
    renderPage()

    expect(await screen.findByText('Error: Tables not available')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Create slot/ })).not.toBeInTheDocument()
  })

  it('still lets staff create slots when only the menus fail', async () => {
    vi.mocked(getAvailableSlotMenus).mockRejectedValue(new Error('Menus not available'))
    renderPage()

    expect(await screen.findByText(/Could not load menus: Menus not available/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Create slot/ })).toBeEnabled()
  })
})

describe('EmployeeSlotsPage: staff change the planning', () => {
  it('puts a new slot in its place among the slots of the day', async () => {
    vi.mocked(createSlot).mockResolvedValue(slot(2, '12:00', '14:00'))
    const user = renderPage()
    await waitFor(() => expect(shownTimes()).toEqual(['19:00–21:00']))

    await user.click(within(section('New slot')).getByRole('button', { name: /^T1/ }))
    await user.click(screen.getByRole('button', { name: /Lunch 12:00–14:00/ }))
    await user.click(screen.getByRole('button', { name: /^Create slot/ }))

    await waitFor(() => expect(shownTimes()).toEqual(['12:00–14:00', '19:00–21:00']))
    expect(createSlot).toHaveBeenCalledWith(
      expect.objectContaining({ date: THURSDAY, from: '12:00', to: '14:00', tableIds: [1] }),
    )
  })

  it('counts a new table and offers it for the next slot', async () => {
    vi.mocked(createTable).mockResolvedValue({ id: 2, code: 'T2', seats: 6 })
    const user = renderPage()
    expect(await screen.findByText('1 tables in the hut')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Table code'), 'T2')
    await user.type(screen.getByLabelText('Seats'), '6')
    await user.click(screen.getByRole('button', { name: 'Add table' }))

    expect(await screen.findByText('2 tables in the hut')).toBeInTheDocument()
    expect(within(section('New slot')).getByRole('button', { name: /^T2/ })).toBeInTheDocument()
  })

  it.each([
    [1, 'Copied 3 slots into 1 week'],
    [2, 'Copied 3 slots into 2 weeks'],
  ])('after copying into %i week(s) says so and opens the first copied week', async (weeks, notice) => {
    vi.mocked(copyWeek).mockResolvedValue({
      sourceWeekStart: '2099-01-12',
      targetWeekStart: NEXT_MONDAY,
      weeks,
      copiedSlots: 3,
    })
    const user = renderPage()

    fireEvent.change(screen.getByLabelText('Number of weeks'), { target: { value: String(weeks) } })
    await user.click(screen.getByRole('button', { name: 'Copy week' }))

    expect(await screen.findByText(notice)).toBeInTheDocument()
    expect(copyWeek).toHaveBeenCalledWith({ sourceWeekStart: '2099-01-12', targetWeekStart: NEXT_MONDAY, weeks })
    expect(screen.getByLabelText('Day')).toHaveValue(NEXT_MONDAY)
    expect(getSlots).toHaveBeenLastCalledWith(NEXT_MONDAY)
  })

  it('ignores the slots of a day that arrive after staff moved to another one', async () => {
    let answer: (slots: TimeSlot[]) => void = () => {}
    vi.mocked(getSlots).mockImplementation((date) =>
      date === THURSDAY
        ? new Promise((resolve) => { answer = resolve })
        : Promise.resolve([slot(7, '10:00', '11:00', date)]),
    )
    renderPage()

    fireEvent.change(screen.getByLabelText('Day'), { target: { value: NEXT_MONDAY } })
    await waitFor(() => expect(shownTimes()).toEqual(['10:00–11:00']))
    answer([slot(1, '19:00', '21:00')])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(shownTimes()).toEqual(['10:00–11:00'])
  })
})
