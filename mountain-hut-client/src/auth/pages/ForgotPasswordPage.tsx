import { useState } from 'react'
import { Link } from 'react-router'
import AuthShell from '../../shared/components/AuthShell.tsx'
import AuthField from '../components/AuthField.tsx'
import Icon from '../../shared/components/Icon.tsx'
import { forgotPassword } from '../api/auth-api.ts'
import Notice from '../../shared/components/Notice.tsx'
import { onDarkLink, largePrimaryButton } from '../../shared/styles.ts'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!email) {
      setError('Please enter your email.')
      return
    }

    setError(null)
    setSubmitting(true)

    try {
      await forgotPassword(email)
      setSubmitted(true)
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthShell
      badge="Mountain Hut"
      title="Forgot Password"
      subtitle="Enter your email to receive password reset instructions."
      footer={
        <>
          Remember your password?{' '}
          <Link to="/login" className={onDarkLink}>
            Log in
          </Link>
        </>
      }
    >
      {submitted ? (
        <div className="space-y-4">
          <Notice tone="success" className="animate-pop-in">
            If an account with that email exists, we have sent a link to reset your password. Please check your inbox.
          </Notice>
          <Link to="/login" className={largePrimaryButton}>
            <Icon name="login" className="w-5 h-5" />
            Back to Log in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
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

          {error && (
            <Notice>
              {error}
            </Notice>
          )}

          <button type="submit" disabled={submitting} className={largePrimaryButton}>
            <Icon name="mail" className="w-5 h-5" />
            {submitting ? 'Sending…' : 'Send Reset Link'}
          </button>
          <p className="text-sm text-stone-500">
            <span aria-hidden="true" className="text-red-600">*</span> Required fields
          </p>
        </form>
      )}
    </AuthShell>
  )
}
