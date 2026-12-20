import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import RequireRole from '../../../src/auth/components/RequireRole.tsx'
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

function LoginStub() {
  const { state } = useLocation()
  return <p>Login page, back to {state?.from}</p>
}

interface Options {
  user: User | null
  allow: string[]
  guestAllowed?: boolean
  loading?: boolean
}

function openProtectedPage({ user, allow, guestAllowed, loading = false }: Options) {
  const auth = {
    user,
    loading,
    login: async () => {
      throw new Error('not used')
    },
    logout: async () => {},
    refreshUser: async () => user,
  }
  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={['/protected']}>
        <Routes>
          <Route path="/" element={<p>Home page</p>} />
          <Route path="/login" element={<LoginStub />} />
          <Route element={<RequireRole allow={allow} guestAllowed={guestAllowed} />}>
            <Route path="/protected" element={<p>Protected page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

const STAFF = ['EMPLOYEE', 'WARDEN']

describe('RequireRole', () => {
  it.each([
    ['HIKER', ['HIKER']],
    ['EMPLOYEE', STAFF],
    ['WARDEN', STAFF],
  ] as const)('shows the page to a %s when it is for them', (type, allow) => {
    openProtectedPage({ user: fakeUser(type), allow: [...allow] })

    expect(screen.getByText('Protected page')).toBeInTheDocument()
  })

  it.each([
    ['HIKER', STAFF],
    ['TEMPORARY', STAFF],
    ['TEMPORARY', ['HIKER']],
    ['EMPLOYEE', ['HIKER']],
    ['WARDEN', ['HIKER']],
  ] as const)('sends a %s to the home page when only %j can see it', (type, allow) => {
    openProtectedPage({ user: fakeUser(type), allow: [...allow] })

    expect(screen.getByText('Home page')).toBeInTheDocument()
    expect(screen.queryByText('Protected page')).not.toBeInTheDocument()
  })

  it('sends a guest to the login, remembering the page they asked for', () => {
    openProtectedPage({ user: null, allow: ['HIKER'] })

    expect(screen.getByText('Login page, back to /protected')).toBeInTheDocument()
  })

  it('shows the page to a guest when guests are allowed', () => {
    openProtectedPage({ user: null, allow: ['HIKER'], guestAllowed: true })

    expect(screen.getByText('Protected page')).toBeInTheDocument()
  })

  it('still keeps staff out of a page open to guests and hikers', () => {
    openProtectedPage({ user: fakeUser('EMPLOYEE'), allow: ['HIKER'], guestAllowed: true })

    expect(screen.getByText('Home page')).toBeInTheDocument()
  })

  it('waits for the session check before deciding, so a page refresh does not log anyone out', () => {
    openProtectedPage({ user: null, allow: ['HIKER'], loading: true })

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(screen.queryByText(/Login page/)).not.toBeInTheDocument()
    expect(screen.queryByText('Protected page')).not.toBeInTheDocument()
  })
})
