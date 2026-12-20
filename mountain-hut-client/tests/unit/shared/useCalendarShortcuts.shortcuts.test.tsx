import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCalendarShortcuts } from '../../../src/shared/hooks/useCalendarShortcuts.ts'

const onPrevious = vi.fn()
const onNext = vi.fn()
const onToday = vi.fn()

function Page({ children }: { children?: React.ReactNode }) {
  useCalendarShortcuts({ onPrevious, onNext, onToday })
  return (
    <>
      <button type="button">Calendar day</button>
      {children}
    </>
  )
}

// MH-274: ← → move the calendar, T goes back to today
describe('useCalendarShortcuts', () => {
  beforeEach(() => vi.clearAllMocks())

  it('calls the matching action for each key', async () => {
    const user = userEvent.setup()
    render(<Page />)

    await user.keyboard('{ArrowLeft}')
    expect(onPrevious).toHaveBeenCalledOnce()
    await user.keyboard('{ArrowRight}')
    expect(onNext).toHaveBeenCalledOnce()
    await user.keyboard('t')
    await user.keyboard('T')
    expect(onToday).toHaveBeenCalledTimes(2)
  })

  it('also works while a button of the page has the focus', async () => {
    const user = userEvent.setup()
    render(<Page />)

    await user.click(screen.getByRole('button', { name: 'Calendar day' }))
    await user.keyboard('{ArrowRight}')
    expect(onNext).toHaveBeenCalledOnce()
  })

  it.each([
    ['a text field', <input aria-label="Field" key="input" />],
    ['a text area', <textarea aria-label="Field" key="textarea" />],
    ['a select', <select aria-label="Field" key="select"><option>One</option></select>],
  ])('does nothing while the focus is in %s', async (_, field) => {
    const user = userEvent.setup()
    render(<Page>{field}</Page>)

    screen.getByLabelText('Field').focus()
    await user.keyboard('{ArrowLeft}{ArrowRight}t')
    expect(onPrevious).not.toHaveBeenCalled()
    expect(onNext).not.toHaveBeenCalled()
    expect(onToday).not.toHaveBeenCalled()
  })

  it('does nothing while a dialog is open', async () => {
    const user = userEvent.setup()
    render(
      <Page>
        <div role="alertdialog" aria-label="Confirm">
          <button type="button">Keep</button>
        </div>
      </Page>,
    )

    await user.keyboard('{ArrowRight}t')
    expect(onNext).not.toHaveBeenCalled()
    expect(onToday).not.toHaveBeenCalled()
  })

  it('ignores the keys with a modifier, and other keys', async () => {
    const user = userEvent.setup()
    render(<Page />)

    await user.keyboard('{Shift>}{ArrowRight}{/Shift}{Meta>}t{/Meta}x{ArrowUp}')
    expect(onNext).not.toHaveBeenCalled()
    expect(onToday).not.toHaveBeenCalled()
    expect(onPrevious).not.toHaveBeenCalled()
  })

  it('stops listening when the page goes away', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<Page />)
    unmount()

    await user.keyboard('{ArrowRight}')
    expect(onNext).not.toHaveBeenCalled()
  })
})
