import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import Layout from '../../../src/shared/components/Layout.tsx'
import { AuthContext, type AuthContextValue } from '../../../src/auth/context/auth-context.ts'
import { pageTitle } from '../../../src/shared/utils/page-title.ts'

vi.mock('../../../src/hikes/api/overdue-api.ts', () => ({
  getOverdueNotifications: vi.fn().mockResolvedValue([]),
  markOverdueNotificationRead: vi.fn(),
  getOverdueResolutions: vi.fn().mockResolvedValue([]),
  markOverdueResolutionRead: vi.fn(),
}))

const guest: AuthContextValue = {
  user: null,
  loading: false,
  login: async () => {
    throw new Error('not used')
  },
  logout: async () => {},
}

function renderAt(path: string) {
  return render(
    <AuthContext.Provider value={guest}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Link to="/meals">See the meals</Link>} />
            <Route path="meals" element={<button type="button">First on the page</button>} />
            <Route path="*" element={<p>Missing</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

// MH-274: usability of every page
describe('pageTitle', () => {
  it('is only the app name on the home', () => {
    expect(pageTitle('/')).toBe('Mountain Hut')
  })

  it.each([
    ['/booking', 'Book a table · Mountain Hut'],
    ['/my-bookings', 'My bookings · Mountain Hut'],
    ['/employee', 'Dashboard · Mountain Hut'],
    ['/employee/slots', 'Manage slots · Mountain Hut'],
    ['/employee/reservations', 'Manage reservations · Mountain Hut'],
    ['/employee/hikes/', 'Active hikes · Mountain Hut'],
  ])('names %s', (path, title) => {
    expect(pageTitle(path)).toBe(title)
  })

  it('says when the page does not exist', () => {
    expect(pageTitle('/nowhere')).toBe('Page not found · Mountain Hut')
  })
})

describe('Layout', () => {
  it('changes the browser tab title when the page changes', async () => {
    const user = userEvent.setup()
    renderAt('/')
    expect(document.title).toBe('Mountain Hut')

    await user.click(screen.getByRole('link', { name: 'See the meals' }))
    expect(document.title).toBe('Meal times & menus · Mountain Hut')
  })

  it('offers a skip link as the first stop of the keyboard, which moves the focus to the page content', async () => {
    const user = userEvent.setup()
    renderAt('/meals')

    await user.tab()
    const skip = screen.getByRole('link', { name: 'Skip to main content' })
    expect(skip).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(screen.getByRole('main')).toHaveFocus()
    // The next Tab goes into the page, not back to the navbar
    await user.tab()
    expect(screen.getByRole('button', { name: 'First on the page' })).toHaveFocus()
  })
})
