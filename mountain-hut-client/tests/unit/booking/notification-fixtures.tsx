import type { ReactNode } from 'react'
import { AuthContext, type AuthContextValue } from '../../../src/auth/context/auth-context.ts'
import type { User } from '../../../src/auth/types/auth.ts'
import type { ReservationNotification } from '../../../src/booking/types/booking.ts'
import {
  NotificationsContext,
  groupUnreadByReservation,
  type NotificationsContextValue,
} from '../../../src/booking/notifications/notifications-context.ts'

// MH-245 test helpers (not a test file itself)

export const fakeUser = (type: User['type'], id = 1): User => ({
  id,
  email: 'test@example.com',
  name: 'Test',
  surname: 'User',
  phoneNumber: '+390000000000',
  type,
})

export function authValue(user: User | null): AuthContextValue {
  return {
    user,
    loading: false,
    login: async () => {
      throw new Error('not used')
    },
    logout: async () => {},
    refreshUser: async () => user,
  }
}

export function notification(overrides: Partial<ReservationNotification> = {}): ReservationNotification {
  return {
    id: 1,
    reservationId: 7,
    type: 'MODIFIED',
    changes: [{ field: 'timeSlot', before: '12:00–14:00', after: '13:00–15:00' }],
    reason: null,
    read: false,
    createdAt: '2026-12-10T10:00:00.000Z',
    reservation: {
      id: 7,
      date: '2026-12-18',
      from: '13:00',
      to: '15:00',
      tableCode: 'T1',
      partySize: 3,
      status: 'PLACED',
    },
    ...overrides,
  }
}

// a fixed notifications value, for components that only read the context
export function notificationsValue(
  list: ReservationNotification[],
  overrides: Partial<NotificationsContextValue> = {},
): NotificationsContextValue {
  const unread = list.filter((n) => !n.read)
  return {
    notifications: list,
    unread,
    unreadCount: unread.length,
    unreadByReservation: groupUnreadByReservation(list),
    markRead: async () => {},
    refresh: async () => {},
    ...overrides,
  }
}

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
