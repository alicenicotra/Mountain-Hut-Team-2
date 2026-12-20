import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it } from 'vitest'
import LoginPage from '../../../src/auth/pages/LoginPage.tsx'
import { AuthContext, type AuthContextValue } from '../../../src/auth/context/auth-context.ts'
import type { User } from '../../../src/auth/types/auth.ts'

const userOf = (type: User['type']): User => ({
  id: 1,
  email: 'test@example.com',
  name: 'Test',
  surname: 'User',
  phoneNumber: '+390000000000',
  type,
})

// `current` is who is already logged in, `loginAs` who the login form logs in
function renderLogin(current: User | null, loginAs: User['type'], from?: string) {
  const auth: AuthContextValue = {
    user: current,
    loading: false,
    login: async () => userOf(loginAs),
    logout: async () => {},
  }
  return render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[{ pathname: '/login', state: from ? { from } : null }]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          {['/employee', '/employee/slots', '/employee/menus', '/booking'].map((path) => (
            <Route key={path} path={path} element={<p>Landed on {path}</p>} />
          ))}
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

async function submitLogin() {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText(/^Email/), 'test@example.com')
  await user.type(screen.getByLabelText(/^Password/), 'Password123!')
  await user.click(screen.getByRole('button', { name: 'Log in' }))
}

// MH-173: after logging in, staff land on their dashboard
describe('LoginPage landing page by role', () => {
  it.each([
    ['EMPLOYEE', '/employee'],
    ['WARDEN', '/employee'],
    ['HIKER', '/booking'],
  ] as const)('sends %s to %s', async (type, path) => {
    renderLogin(null, type)
    await submitLogin()
    expect(await screen.findByText(`Landed on ${path}`)).toBeInTheDocument()
  })

  it('still goes back to the page the staff member asked for', async () => {
    renderLogin(null, 'EMPLOYEE', '/employee/menus')
    await submitLogin()
    expect(await screen.findByText('Landed on /employee/menus')).toBeInTheDocument()
  })

  // MH-274: e.g. the "Log in" link of Book a table, a page staff can not open
  it.each(['/booking', '/my-bookings', '/my-hikes'])('sends staff to the dashboard when they came from %s', async (from) => {
    renderLogin(null, 'WARDEN', from)
    await submitLogin()
    expect(await screen.findByText('Landed on /employee')).toBeInTheDocument()
  })

  it('sends hikers to their page when they came from the staff area', async () => {
    renderLogin(null, 'HIKER', '/employee/slots')
    await submitLogin()
    expect(await screen.findByText('Landed on /booking')).toBeInTheDocument()
  })

  it('still sends hikers back to Book a table', async () => {
    renderLogin(null, 'HIKER', '/booking')
    await submitLogin()
    expect(await screen.findByText('Landed on /booking')).toBeInTheDocument()
  })

  it('offers the dashboard to staff who are already logged in', () => {
    renderLogin(userOf('EMPLOYEE'), 'EMPLOYEE')
    expect(screen.getByRole('link', { name: 'Open dashboard' })).toHaveAttribute('href', '/employee')
  })
})
