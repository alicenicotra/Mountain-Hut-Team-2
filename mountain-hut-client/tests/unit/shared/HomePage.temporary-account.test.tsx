import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import HomePage from '../../../src/shared/pages/HomePage.tsx'
import { AuthContext } from '../../../src/auth/context/auth-context.ts'
import type { User } from '../../../src/auth/types/auth.ts'

const fakeUser = (type: User['type']): User => ({
  id: 1,
  email: 'test@example.com',
  name: 'Test',
  surname: 'User',
  phoneNumber: '+390000000000',
  type,
})

const refreshUser = vi.fn()
const logout = vi.fn()

function LoginStub() {
  const { state } = useLocation()
  return <p>Login page: {state?.message}</p>
}

function home(user: User | null) {
  const auth = {
    user,
    loading: false,
    login: async () => {
      throw new Error('not used')
    },
    logout,
    refreshUser,
  }
  return (
    <AuthContext.Provider value={auth}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<LoginStub />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>
  )
}

// Lets the pending promises finish, with the fake clock moved by `ms`
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

const PASSWORD_UPDATED = 'Login page: Password updated successfully. Please log in with your new password.'

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  logout.mockResolvedValue(undefined)
  refreshUser.mockResolvedValue(fakeUser('TEMPORARY'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('HomePage: waiting for the password of a temporary account', () => {
  it('checks the account every 3 seconds and stays on the page while it is temporary', async () => {
    render(home(fakeUser('TEMPORARY')))
    expect(refreshUser).not.toHaveBeenCalled()

    await advance(3000)
    expect(refreshUser).toHaveBeenCalledTimes(1)
    await advance(3000)
    expect(refreshUser).toHaveBeenCalledTimes(2)
    expect(screen.getByText(/Waiting for password change/)).toBeInTheDocument()
    expect(logout).not.toHaveBeenCalled()
  })

  it('logs out and opens the login when the password has been set', async () => {
    render(home(fakeUser('TEMPORARY')))
    refreshUser.mockResolvedValue(fakeUser('HIKER'))

    await advance(3000)

    expect(logout).toHaveBeenCalledTimes(1)
    expect(screen.getByText(PASSWORD_UPDATED)).toBeInTheDocument()
  })

  it('checks at once when the user comes back to the window', async () => {
    render(home(fakeUser('TEMPORARY')))
    refreshUser.mockResolvedValue(null) // the password change closed the session

    fireEvent.focus(window)
    await advance(0)

    expect(screen.getByText(PASSWORD_UPDATED)).toBeInTheDocument()
  })

  it('checks on the changes of the other tabs, only when they are about the account', async () => {
    render(home(fakeUser('TEMPORARY')))

    fireEvent(window, new StorageEvent('storage', { key: 'something_else' }))
    expect(refreshUser).not.toHaveBeenCalled()

    fireEvent(window, new StorageEvent('storage', { key: 'mountain_hut_auth_changed' }))
    expect(refreshUser).toHaveBeenCalledTimes(1)
    await advance(0)
  })

  it('keeps waiting when a check fails', async () => {
    render(home(fakeUser('TEMPORARY')))
    refreshUser.mockRejectedValueOnce(new Error('Network error'))

    await advance(3000)
    expect(screen.getByText(/Waiting for password change/)).toBeInTheDocument()
    await advance(3000)
    expect(refreshUser).toHaveBeenCalledTimes(2)
  })

  it('opens the login when the account stops being temporary while the page is open', async () => {
    const { rerender } = render(home(fakeUser('TEMPORARY')))

    rerender(home(fakeUser('HIKER')))
    await advance(0)

    expect(logout).toHaveBeenCalledTimes(1)
    expect(screen.getByText(PASSWORD_UPDATED)).toBeInTheDocument()
  })

  it('stops checking when the page is closed, and ignores an answer that arrives later', async () => {
    let answer: (user: User) => void = () => {}
    refreshUser.mockReturnValue(new Promise<User>((resolve) => { answer = resolve }))
    const { unmount } = render(home(fakeUser('TEMPORARY')))
    await advance(3000)

    unmount()
    answer(fakeUser('HIKER'))
    await advance(9000)

    expect(refreshUser).toHaveBeenCalledTimes(1)
    expect(logout).not.toHaveBeenCalled()
  })

  it('never checks the account of other visitors', async () => {
    render(home(fakeUser('HIKER')))

    fireEvent.focus(window)
    await advance(9000)

    expect(refreshUser).not.toHaveBeenCalled()
    expect(logout).not.toHaveBeenCalled()
  })
})

describe('HomePage: slides', () => {
  const currentTitle = () => screen.queryByRole('heading', { level: 3 })?.textContent
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

  it('moves to the next slide every 10 seconds, and after the last one starts again', async () => {
    render(home(null))
    const first = currentTitle()

    await advance(10_000)
    const second = currentTitle()
    expect(second).not.toBe(first)

    click('Previous slide')
    expect(currentTitle()).toBe(first)

    click('Previous slide') // before the first there is the last
    click('Next slide')
    expect(currentTitle()).toBe(first)

    click('Previous slide')
    await advance(10_000)
    expect(currentTitle()).toBe(first)
  })

  it('stops while the mouse is on the slide', async () => {
    const { container } = render(home(null))
    const first = currentTitle()
    const box = container.querySelector('.rounded-3xl')!

    fireEvent.mouseEnter(box)
    await advance(30_000)
    expect(currentTitle()).toBe(first)

    fireEvent.mouseLeave(box)
    await advance(10_000)
    expect(currentTitle()).not.toBe(first)
  })

  it('opens the slide of the chosen dot, also from the video', () => {
    render(home(null))
    const first = currentTitle()

    click('Previous slide') // the video, the last slide: it has no title
    expect(currentTitle()).toBeUndefined()
    click('Go to slide 1')
    expect(currentTitle()).toBe(first)
    click('Go to slide 2')
    expect(currentTitle()).not.toBe(first)
  })
})
