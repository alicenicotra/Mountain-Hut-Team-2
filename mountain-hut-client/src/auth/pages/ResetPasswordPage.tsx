import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import AuthShell from '../../shared/components/AuthShell.tsx'
import AuthField from '../components/AuthField.tsx'
import Icon from '../../shared/components/Icon.tsx'
import { resetPassword } from '../api/auth-api.ts'
import { ApiError } from '../../shared/api/client.ts'
import { useAuth } from '../hooks/useAuth.ts'
import Notice from '../../shared/components/Notice.tsx'
import { onDarkLink, largePrimaryButton } from '../../shared/styles.ts'

export default function ResetPasswordPage() {
  const { logout } = useAuth()
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''

  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!token) {
      setError('Invalid or missing password reset token.')
      return
    }
    if (!password || password.length < 8) {
      setError('Password must be at least 8 characters long.')
      return
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setError(null)
    setSubmitting(true)

    try {
      await resetPassword(token, password)
      try {
        localStorage.setItem('mountain_hut_auth_password_reset', Date.now().toString())
        localStorage.setItem('mountain_hut_auth_changed', Date.now().toString())
        await logout()
      } catch {
        // ignore background logout errors
      }
      setSuccess(true)
    } catch (err) {
      if (err instanceof ApiError && err.message) {
        let clean = err.message
        const jsonStartIndex = clean.indexOf('{')
        if (jsonStartIndex !== -1) {
          try {
            const parsed = JSON.parse(clean.slice(jsonStartIndex))
            if (typeof parsed.message === 'string') clean = parsed.message
            else if (typeof parsed.error === 'string') clean = parsed.error
          } catch {
            clean = clean.replace(/^API error \d+:\s*/, '')
          }
        } else {
          clean = clean.replace(/^API error \d+:\s*/, '')
        }
        setError(clean)
      } else {
        setError('Something went wrong. Please try again.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthShell
      badge="Mountain Hut"
      title="Reset Password"
      subtitle="Set a new password for your account."
      footer={
        <>
          Back to{' '}
          <Link to="/login" className={onDarkLink}>
            Log in
          </Link>
        </>
      }
    >
      {success ? (
        <div className="space-y-4">
          <Notice tone="success" className="animate-pop-in">
            Your password has been reset successfully. You can now log in with your new password.
          </Notice>
          <Link to="/login" className={largePrimaryButton}>
            <Icon name="login" className="w-5 h-5" />
            Go to Log in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          {!token && (
            <Notice>
              Missing reset token. Please use the link provided in your email.
            </Notice>
          )}

          <AuthField
            id="password"
            required
            label="New Password"
            icon="lock"
            type="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />

          <AuthField
            id="confirmPassword"
            required
            label="Confirm New Password"
            icon="lock"
            type="password"
            autoComplete="new-password"
            placeholder="Repeat password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />

          {error && (
            <Notice>
              {error}
            </Notice>
          )}

          <button type="submit" disabled={submitting || !token} className={largePrimaryButton}>
            <Icon name="key" className="w-5 h-5" />
            {submitting ? 'Resetting…' : 'Reset Password'}
          </button>
          <p className="text-sm text-stone-500">
            <span aria-hidden="true" className="text-red-600">*</span> Required fields
          </p>
        </form>
      )}
    </AuthShell>
  )
}
