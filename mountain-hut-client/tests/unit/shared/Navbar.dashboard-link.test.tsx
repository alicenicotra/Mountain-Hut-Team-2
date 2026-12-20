import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import Navbar from '../../../src/shared/components/Navbar.tsx'
import { AuthContext, type AuthContextValue } from '../../../src/auth/context/auth-context.ts'
import type { User } from '../../../src/auth/types/auth.ts'

function renderNavbar(type: User['type'] | null, path = '/') {
  const auth: AuthContextValue = {
    user: type
      ? { id: 1, email: 'test@example.com', name: 'Test', surname: 'User', phoneNumber: '+390000000000', type }
      : null,
    loading: false,
    login: async () => {
      throw new Error('not used')
    },
    logout: async () => {},
  }
  return render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[path]}>
        <Navbar />
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

describe('Navbar dashboard link', () => {
  it.each(['EMPLOYEE', 'WARDEN'] as const)('is shown to %s', (type) => {
    renderNavbar(type)
    const links = screen.getAllByRole('link', { name: 'Dashboard' })
    expect(links.length).toBeGreaterThan(0)
    links.forEach((link) => expect(link).toHaveAttribute('href', '/employee'))
  })

  it.each(['HIKER', null] as const)('is hidden from %s', (type) => {
    renderNavbar(type)
    expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument()
  })

  it('is not marked as the current page on Manage slots', () => {
    renderNavbar('EMPLOYEE', '/employee/slots')
    screen.getAllByRole('link', { name: 'Dashboard' }).forEach((link) => {
      expect(link).not.toHaveAttribute('aria-current')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }))
    expect(screen.getByRole('menuitem', { name: 'Manage slots' })).toHaveAttribute('aria-current', 'page')
  })
})
