import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { ApiError } from '../../shared/api/client.ts'
import { useAuth } from '../hooks/useAuth.ts'
import AuthShell from '../../shared/components/AuthShell.tsx'
import AuthField from '../components/AuthField.tsx'
import Icon from '../../shared/components/Icon.tsx'
import LogoutConfirmDialog from '../../shared/components/LogoutConfirmDialog.tsx'
import { onDarkLink, largePrimaryButton } from '../../shared/styles.ts'

// where each role lands after login
function homeFor(type: string): string {
  if (type === 'HIKER') return '/booking'
  if (type === 'TEMPORARY') return '/'
  return '/employee' // staff dashboard (MH-173)
}

// Pages only hikers can open, and the staff area. A "from" the role can not open would
// end on the home, e.g. staff logging in from the "Log in" link of Book a table (MH-274)
const HIKER_PAGES = ['/booking', '/my-bookings', '/hikes', '/my-hikes']
const STAFF = ['EMPLOYEE', 'WARDEN']

function landingFor(type: string, from: string | undefined): string {
  if (!from) return homeFor(type)
  const forbidden = STAFF.includes(type)
    ? HIKER_PAGES.includes(from)
    : from === '/employee' || from.startsWith('/employee/') || (type !== 'HIKER' && HIKER_PAGES.includes(from))
  return forbidden ? homeFor(type) : from
}

export default function LoginPage() {
  const { user, login, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from
  const notice = (location.state as { message?: string } | null)?.message

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [confirmingLogout, setConfirmingLogout] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!email || !password) return setError('Please enter email and password.')

    setError(null)
    setSubmitting(true)
    try {
      const u = await login(email, password)
      navigate(landingFor(u.type, from), { replace: true })
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? 'Invalid email or password.'
          : 'Something went wrong. Please try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  if (user) {
    return (
      <AuthShell badge="Mountain Hut" title={`Welcome back, ${user.name}`} subtitle="You're already logged in.">
        <div className="space-y-4">
          <Link to={homeFor(user.type)} className={largePrimaryButton}>
            <Icon name={user.type === 'HIKER' ? 'calendar' : user.type === 'TEMPORARY' ? 'user' : 'tables'} className="w-5 h-5" />
            {user.type === 'HIKER' ? 'Book a table' : user.type === 'TEMPORARY' ? 'Go to Home' : 'Open dashboard'}
          </Link>
          <button
            type="button"
            onClick={() => setConfirmingLogout(true)}
            className="w-full text-sm text-stone-600 hover:text-green-700 underline cursor-pointer"
          >
            Log out
          </button>
        </div>
        <LogoutConfirmDialog
          open={confirmingLogout}
          onConfirm={() => {
            setConfirmingLogout(false)
            void logout().catch((error: unknown) => console.error('Logout failed:', error))
          }}
          onCancel={() => setConfirmingLogout(false)}
        />
      </AuthShell>
    )
  }

  return (
    <AuthShell
      badge="High Altitude Hut • 2,354 m"
      title="Welcome back"
      subtitle="Log in to book your table at the summit."
      footer={
        <>
          No account yet?{' '}
          <Link to="/register" className={onDarkLink}>
            Create one
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        {notice && (
          <div role="status" className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-3.5 py-2.5 text-sm text-green-800 animate-pop-in">
            <Icon name="check" className="w-5 h-5" />
            {notice}
          </div>
        )}
        <AuthField
          id="email"
          required
          label="Email"
          icon="mail"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <AuthField
          id="password"
          required
          label="Password"
          icon="lock"
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            aria-controls="password"
            onClick={() => setShowPassword((visible) => !visible)}
            className="text-sm font-medium text-stone-600 hover:text-green-700 underline cursor-pointer"
          >
            {showPassword ? 'Hide password' : 'Show password'}
          </button>
          <Link
            to="/forgot-password"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-green-700 underline"
          >
            <Icon name="key" className="w-4 h-4" />
            Forgot password?
          </Link>
        </div>

        {error && (
          <div role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
            <Icon name="warning" className="w-5 h-5" />
            {error}
          </div>
        )}

        <button type="submit" disabled={submitting} className={largePrimaryButton}>
          <Icon name="login" className="w-5 h-5" />
          {submitting ? 'Logging in…' : 'Log in'}
        </button>
        <p className="text-sm text-stone-500">
          <span aria-hidden="true" className="text-red-600">*</span> Required fields
        </p>
      </form>
    </AuthShell>
  )
}