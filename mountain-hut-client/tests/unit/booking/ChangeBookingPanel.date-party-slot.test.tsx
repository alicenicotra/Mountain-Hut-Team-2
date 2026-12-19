import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ChangeBookingPanel from '../../../src/booking/components/ChangeBookingPanel.tsx'
import { getAvailability } from '../../../src/booking/api/availability-api.ts'
import { changeBooking } from '../../../src/booking/api/bookings-api.ts'
import { ApiError } from '../../../src/shared/api/client.ts'
import { shiftDate, todayString } from '../../../src/shared/utils/date.ts'
import type { SlotAvailability } from '../../../src/booking/types/availability.ts'
import type { MyBooking } from '../../../src/booking/types/booking.ts'

vi.mock('../../../src/booking/api/availability-api.ts', () => ({ getAvailability: vi.fn() }))
vi.mock('../../../src/booking/api/bookings-api.ts', () => ({ changeBooking: vi.fn() }))

const DAY = '2099-01-15'
const OTHER_DAY = '2099-01-20'

const booking: MyBooking = {
  id: 12,
  date: DAY,
  slotId: 3,
  from: '12:00',
  to: '14:00',
  partySize: 2,
  status: 'PLACED',
  description: null,
  createdAt: '2026-12-01 10:00:00',
  reservations: [{ reservationId: 12, tableId: 1, seats: 2 }],
}

const slot = (slotId: number, from: string, to: string, available = true): SlotAvailability => ({
  slotId,
  from,
  to,
  availableSeats: available ? 8 : 0,
  available,
  tables: [],
  allocation: null,
})

const SLOTS: Record<string, SlotAvailability[]> = {
  [DAY]: [slot(3, '12:00', '14:00', false), slot(4, '19:00', '21:00'), slot(5, '21:30', '22:30', false)],
  [OTHER_DAY]: [slot(8, '12:00', '14:00')],
}

function renderPanel(overrides: Partial<MyBooking> = {}) {
  const onChanged = vi.fn()
  render(<ChangeBookingPanel booking={{ ...booking, ...overrides }} onCancel={vi.fn()} onChanged={onChanged} />)
  return { onChanged, user: userEvent.setup() }
}

const slotButton = (time: string) => screen.findByRole('button', { name: new RegExp(time) })
const save = () => screen.getByRole('button', { name: 'Save changes' })
const setPartySize = (value: string) =>
  fireEvent.change(screen.getByLabelText('Party size'), { target: { value } })
const pickOtherDay = () => fireEvent.click(screen.getByRole('button', { name: /January 20th, 2099/ }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getAvailability).mockImplementation(async (date, partySize) => ({
    date,
    partySize,
    slots: SLOTS[date] ?? [],
  }))
  vi.mocked(changeBooking).mockResolvedValue({} as Awaited<ReturnType<typeof changeBooking>>)
})

describe('ChangeBookingPanel: date, party size and slot', () => {
  it('offers the free slots and the current one, even when it is full', async () => {
    renderPanel()

    expect(await slotButton('12:00–14:00')).toHaveTextContent('current slot')
    expect(await slotButton('12:00–14:00')).toHaveAttribute('aria-pressed', 'true')
    expect(await slotButton('19:00–21:00')).toHaveTextContent('8 seats free')
    expect(screen.queryByRole('button', { name: /21:30–22:30/ })).not.toBeInTheDocument()
  })

  it('sends only the new slot when only the slot changes', async () => {
    const { user, onChanged } = renderPanel()

    await user.click(await slotButton('19:00–21:00'))
    await user.click(save())

    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    expect(changeBooking).toHaveBeenCalledWith(12, { slotId: 4 })
  })

  it('checks the availability for the new party size, then sends it', async () => {
    const { user, onChanged } = renderPanel()
    await slotButton('12:00–14:00')

    setPartySize('5')
    await slotButton('12:00–14:00')
    expect(getAvailability).toHaveBeenLastCalledWith(DAY, 5)
    await user.click(save())

    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(changeBooking).toHaveBeenCalledWith(12, { partySize: 5 })
  })

  it.each(['0', '1000'])('does not accept a party of %s people', async (value) => {
    const { user } = renderPanel()
    await slotButton('12:00–14:00')

    setPartySize(value)
    await user.click(save())

    expect(screen.getByRole('alert')).toHaveTextContent(/Party size must be between 1 and \d+/)
    expect(getAvailability).toHaveBeenCalledTimes(1) // no request for a size that cannot be booked
    expect(changeBooking).not.toHaveBeenCalled()
  })

  it('asks for a slot of the new date before saving', async () => {
    const { user, onChanged } = renderPanel()
    await slotButton('12:00–14:00')

    pickOtherDay()
    expect(await slotButton('12:00–14:00')).toHaveAttribute('aria-pressed', 'false')
    expect(getAvailability).toHaveBeenLastCalledWith(OTHER_DAY, 2)

    await user.click(save())
    expect(screen.getByRole('alert')).toHaveTextContent('Please choose a time slot.')
    expect(changeBooking).not.toHaveBeenCalled()

    await user.click(await slotButton('12:00–14:00'))
    await user.click(save())
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(changeBooking).toHaveBeenCalledWith(12, { slotId: 8 })
  })

  it('says when the new date has no slots', async () => {
    vi.mocked(getAvailability).mockImplementation(async (date, partySize) => ({ date, partySize, slots: [] }))
    renderPanel()

    // On the day of the booking its own slot is always there
    expect(await slotButton('12:00–14:00')).toHaveTextContent('current slot')

    pickOtherDay()
    expect(await screen.findByText('No available slots for this date and party size.')).toBeInTheDocument()
  })

  it('tells when the slots cannot be loaded', async () => {
    vi.mocked(getAvailability).mockRejectedValue(new Error('Network error'))
    renderPanel()

    expect(await screen.findByText(/Could not load slots: Network error/)).toBeInTheDocument()
  })

  it('does not change a booking that starts in less than 48 hours', async () => {
    const tomorrow = shiftDate(todayString(), 1)
    vi.mocked(getAvailability).mockImplementation(async (date, partySize) => ({
      date,
      partySize,
      slots: [slot(3, '12:00', '14:00')],
    }))
    const { user } = renderPanel({ date: tomorrow })
    expect(await screen.findByText('No available slots for this date and party size.')).toBeInTheDocument()

    await user.click(save())

    expect(screen.getByRole('alert')).toHaveTextContent('Changes require at least 48 hours before the original slot.')
    expect(changeBooking).not.toHaveBeenCalled()
  })

  it('does not save a slot that is no longer offered for the new party size', async () => {
    vi.mocked(getAvailability).mockImplementation(async (date, partySize) => ({
      date,
      partySize,
      slots: [slot(3, '12:00', '14:00'), slot(4, '19:00', '21:00', partySize <= 2)],
    }))
    const { user } = renderPanel()
    await user.click(await slotButton('19:00–21:00'))

    setPartySize('6')
    await slotButton('12:00–14:00')
    await user.click(save())

    expect(screen.getByRole('alert')).toHaveTextContent('Choose a slot at least 48 hours in the future.')
    expect(changeBooking).not.toHaveBeenCalled()
  })
})

describe('ChangeBookingPanel: the server refuses the change', () => {
  it.each([
    [new ApiError(401, 'Unauthorized'), 'Your session has ended. Please log in again.'],
    [new ApiError(404, 'Not found'), 'This booking or slot no longer exists. Please refresh the page.'],
    [new ApiError(409, 'Not enough seats in this slot'), 'Not enough seats in this slot'],
    [new ApiError(400, 'Invalid body'), 'Some details are invalid. Please check your changes.'],
    [new ApiError(500, 'Boom'), 'Something went wrong. Please try again.'],
    [new Error('Network error'), 'Something went wrong. Please try again.'],
  ])('shows a clear message for %s', async (error, message) => {
    vi.mocked(changeBooking).mockRejectedValue(error)
    const { user, onChanged } = renderPanel()
    await user.click(await slotButton('19:00–21:00'))

    await user.click(save())

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(onChanged).not.toHaveBeenCalled()
    expect(save()).toBeEnabled() // the hiker can try again
  })
})
