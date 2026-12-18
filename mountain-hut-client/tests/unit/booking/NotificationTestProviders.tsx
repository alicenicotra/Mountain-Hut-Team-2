import type { ReactNode } from 'react'
import { AuthContext } from '../../../src/auth/context/auth-context.ts'
import type { User } from '../../../src/auth/types/auth.ts'
import {
  NotificationsContext,
  type NotificationsContextValue,
} from '../../../src/booking/notifications/notifications-context.ts'
import { authValue } from './notification-fixtures.ts'

// MH-245 test wrapper: fixed auth + notifications values (not a test file itself)
export function WithContexts({
  user,
  notifications,
  children,
}: Readonly<{ user: User | null; notifications: NotificationsContextValue; children: ReactNode }>) {
  return (
    <AuthContext.Provider value={authValue(user)}>
      <NotificationsContext.Provider value={notifications}>{children}</NotificationsContext.Provider>
    </AuthContext.Provider>
  )
}
