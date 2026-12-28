"use client";

import { useState, type FormEvent } from "react";
import { ApiError, apiUrl, signIn, signUp } from "@/lib/api";
import { useAuth } from "../AuthProvider";

export function AuthForm({ googleFailed }: { googleFailed: boolean }) {
  const { google, welcome } = useAuth();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    googleFailed ? "Google sign-in did not finish. Try again, or use your email." : null,
  );
  const [fields, setFields] = useState<Record<string, string>>({});

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const login = { email: text("email"), password: text("password") };
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await welcome(await (creating ? signUp({ ...login, name: text("name") }) : signIn(login)));
    } catch (err) {
      const body = err instanceof ApiError ? err.body : null;
      if (body?.details?.length) {
        setFields(Object.fromEntries(body.details.map((d) => [d.path, d.message])));
      } else setError(body?.message ?? "Something went wrong. Try again.");
      setBusy(false);
    }
  }

  function switchMode() {
    setCreating((c) => !c);
    setError(null);
    setFields({});
  }

  return (
    <section className="card auth-card">
      <h2>{creating ? "Create an account" : "Sign in"}</h2>
      {google && (
        <>
          <button
            type="button"
            className="btn-secondary auth-google"
            onClick={() => window.location.assign(apiUrl("/api/auth/google"))}
          >
            <GoogleMark />
            Continue with Google
          </button>
          <p className="auth-or">or use your email</p>
        </>
      )}
      <form onSubmit={submit} noValidate aria-label={creating ? "Create an account" : "Sign in"}>
        {creating && (
          <Field name="name" label="Name (optional)" autoComplete="name" error={fields.name} />
        )}
        <Field name="email" label="Email" type="email" autoComplete="email" error={fields.email} />
        <Field
          name="password"
          label="Password"
          type="password"
          autoComplete={creating ? "new-password" : "current-password"}
          hint={creating ? "At least 8 characters." : undefined}
          error={fields.password}
        />
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? "One moment…" : creating ? "Create account" : "Sign in"}
        </button>
      </form>
      <p className="auth-switch">
        {creating ? "Already have an account?" : "New here?"}{" "}
        <button type="button" className="link-btn" onClick={switchMode}>
          {creating ? "Sign in" : "Create an account"}
        </button>
      </p>
    </section>
  );
}

function Field({
  name,
  label,
  hint,
  error,
  ...input
}: {
  name: string;
  label: string;
  type?: string;
  autoComplete: string;
  hint?: string;
  error?: string;
}) {
  const noteId = `${name}-note`;
  const note = error ?? hint;
  return (
    <div className="field-stack">
      <label className="field-label" htmlFor={name}>
        {label}
      </label>
      <input
        id={name}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? noteId : undefined}
        {...input}
      />
      {note && (
        <p id={noteId} className={error ? "auth-field-error" : "field-hint"}>
          {note}
        </p>
      )}
    </div>
  );
}

/** Google's own colors: its branding rules require them on a sign-in button. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" width="16" height="16" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}
