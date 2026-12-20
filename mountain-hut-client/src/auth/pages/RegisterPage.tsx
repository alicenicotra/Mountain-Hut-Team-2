import { useActionState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";

import { register } from "../api/auth-api.ts";
import { ApiError } from "../../shared/api/client.ts";
import { useAuth } from "../hooks/useAuth.ts";
import AuthShell from "../../shared/components/AuthShell.tsx";
import AuthField from "../components/AuthField.tsx";
import Icon from "../../shared/components/Icon.tsx";
import Notice from "../../shared/components/Notice.tsx";
import { onDarkLink, largePrimaryButton } from "../../shared/styles.ts";

const MIN_PASSWORD_LENGTH = 8; // TODO: align with registerSchema in auth.schema.ts

interface RegisterFormValues {
  name: string;
  surname: string;
  email: string;
  phone: string;
  emergencyContact: string;
  notes: string;
}

interface RegisterActionState {
  error: string | null;
  values: RegisterFormValues;
}

const initialValues: RegisterFormValues = {
  name: "",
  surname: "",
  email: "",
  phone: "",
  emergencyContact: "",
  notes: "",
};

export default function RegisterPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;

  const [state, formAction, isPending] = useActionState<
    RegisterActionState,
    FormData
  >(
    async (_prevState, formData) => {
      const values: RegisterFormValues = {
        name: String(formData.get("name") ?? ""),
        surname: String(formData.get("surname") ?? ""),
        email: String(formData.get("email") ?? ""),
        phone: String(formData.get("phone") ?? ""),
        emergencyContact: String(formData.get("emergencyContact") ?? ""),
        notes: String(formData.get("notes") ?? ""),
      };
      const password = String(formData.get("password") ?? "");
      const confirm = String(formData.get("confirm") ?? "");

      if (
        ![
          values.name,
          values.surname,
          values.email,
          values.phone,
          password,
        ].every((v) => v.trim())
      ) {
        return { error: "Please fill in all required fields.", values };
      }
      if (password.length < MIN_PASSWORD_LENGTH) {
        return {
          error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
          values,
        };
      }
      if (password !== confirm) {
        return { error: "Passwords do not match.", values };
      }

      const emergencyContact = values.emergencyContact.trim();
      const notes = values.notes.trim();

      try {
        await register({
          name: values.name.trim(),
          surname: values.surname.trim(),
          email: values.email.trim(),
          phoneNumber: values.phone.trim(),
          ...(emergencyContact && { emergencyContact }),
          ...(notes && { notes: notes }),
          password,
          type: "HIKER", // only hikers sign up themselves; staff accounts are created by a manager
        });
        // registering doesn't start a session, so log in right away
        await login(values.email.trim(), password);
        navigate(from ?? "/booking", { replace: true });
        return { error: null, values };
      } catch (err) {
        console.error("Registration error:", err);
        if (err instanceof ApiError && err.status === 409) {
          return {
            error:
              "An error occurred while trying to register your account, try with a different email or phone number.",
            values,
          };
        }
        if (err instanceof ApiError && err.status === 400) {
          return {
            error:
              "Some fields are invalid. Please check your email, phone number and password.",
            values,
          };
        }
        if (err instanceof ApiError && err.message) {
          return { error: err.message, values };
        }
        return { error: "Something went wrong. Please try again.", values };
      }
    },
    { error: null, values: initialValues },
  );

  // already logged in: nothing to register
  if (user) return <Navigate to="/" replace />;

  return (
    <AuthShell
      width="2xl"
      badge="Join the Hut"
      title="Create your account"
      subtitle="Book tables, manage your reservations and share your dietary needs."
      footer={
        <>
          Already have an account?{" "}
          <Link
            to="/login"
            className={onDarkLink}
          >
            Log in
          </Link>
        </>
      }
    >
      <form action={formAction} className="space-y-5" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-4">
          <AuthField
            id="name"
            name="name"
            required
            label="Name"
            icon="user"
            autoComplete="given-name"
            defaultValue={state.values.name}
          />
          <AuthField
            id="surname"
            name="surname"
            required
            label="Surname"
            icon="user"
            autoComplete="family-name"
            defaultValue={state.values.surname}
          />
          <AuthField
            id="email"
            name="email"
            required
            label="Email"
            icon="mail"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            defaultValue={state.values.email}
          />
          <AuthField
            id="phone"
            name="phone"
            required
            label="Phone number"
            icon="phone"
            type="tel"
            autoComplete="tel"
            placeholder="+39 333 123 4567"
            defaultValue={state.values.phone}
          />
          <div className="sm:col-span-2">
            <AuthField
              id="emergencyContact"
              name="emergencyContact"
              label="Emergency contact"
              icon="phone"
              type="tel"
              autoComplete="tel"
              placeholder="+39 333 987 6543"
              defaultValue={state.values.emergencyContact}
            />
          </div>
          <AuthField
            id="password"
            name="password"
            required
            label="Password"
            icon="lock"
            type="password"
            autoComplete="new-password"
            hint={`At least ${MIN_PASSWORD_LENGTH} characters`}
          />
          <AuthField
            id="confirm"
            name="confirm"
            required
            label="Confirm password"
            icon="lock"
            type="password"
            autoComplete="new-password"
          />
          <div className="sm:col-span-2">
            <AuthField
              id="notes"
              name="notes"
              label="Notes"
              icon="pencil"
              placeholder='E.g. "registered mountain guide"'
              defaultValue={state.values.notes}
            />
          </div>
        </div>

        {state.error && (
          <Notice>
            {state.error}
          </Notice>
        )}

        <button type="submit" disabled={isPending} className={largePrimaryButton}>
          <Icon name="check" className="w-5 h-5" />
          {isPending ? "Creating account…" : "Create account"}
        </button>
        <p className="text-sm text-stone-500">
          <span aria-hidden="true" className="text-red-600">
            *
          </span>{" "}
          Required fields
        </p>
      </form>
    </AuthShell>
  );
}
