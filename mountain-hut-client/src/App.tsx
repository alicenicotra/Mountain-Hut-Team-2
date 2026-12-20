import { BrowserRouter, Routes, Route } from "react-router";
import { Layout, HomePage, NotFoundPage } from "./shared/index.ts";
import { AuthProvider, RequireRole, LoginPage, RegisterPage, ForgotPasswordPage, ResetPasswordPage } from "./auth/index.ts";
import { BookingPage, ManageReservationsPage, MyBookingsPage, NotificationsProvider } from "./booking/index.ts";
import { EmployeeSlotsPage } from "./slots/index.ts";
import { ManageMenusPage, ManageSlotMenusPage } from "./menus/index.ts";
import { MealsPage } from "./meals/index.ts";
import { RegisterHikePage, MyHikesPage, StaffHikesPage, EmergencyDetailsPage } from "./hikes/index.ts";
import { EmployeeDashboardPage } from "./dashboard/index.ts";
const STAFF = ["EMPLOYEE", "WARDEN"];

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <NotificationsProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<HomePage />} />
            <Route path="login" element={<LoginPage />} />
            <Route path="register" element={<RegisterPage />} />
            <Route path="meals" element={<MealsPage />} />
            <Route path="forgot-password" element={<ForgotPasswordPage />} />
            <Route path="reset-password" element={<ResetPasswordPage />} />
            {/* guests can browse availability, hikers can book, staff can't */}
            <Route element={<RequireRole allow={["HIKER"]} guestAllowed />}>
              <Route path="booking" element={<BookingPage />} />
            </Route>

            {/* hikers only */}
            <Route element={<RequireRole allow={["HIKER"]} />}>
              <Route path="my-bookings" element={<MyBookingsPage />} />
              <Route path="hikes" element={<RegisterHikePage />} />
              <Route path="my-hikes" element={<MyHikesPage />} />
            </Route>

            {/* employees and wardens only */}
            <Route element={<RequireRole allow={STAFF} />}>
              <Route path="employee" element={<EmployeeDashboardPage />} />
              <Route path="employee/slots" element={<EmployeeSlotsPage />} />
              <Route path="employee/slots/:slotId/menus" element={<ManageSlotMenusPage />} />
              <Route path="employee/menus" element={<ManageMenusPage />} />
              <Route path="employee/reservations" element={<ManageReservationsPage />} />
              <Route path="employee/hikes" element={<StaffHikesPage />} />
              <Route path="employee/hikes/:id/emergency" element={<EmergencyDetailsPage />} />
            </Route>

            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
        </NotificationsProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;