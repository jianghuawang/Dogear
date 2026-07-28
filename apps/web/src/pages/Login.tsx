import React, { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useBootstrap, useLogin, useRegister } from '../queries';
import { ApiClientError } from '../api';
import { Loading } from '../components/States';
import { Button } from '../components/ui/Controls';
import { Icon } from '../components/ui/Icon';
import { Logo } from '../components/ui/Logo';

/**
 * Sign in / first-run owner setup.
 *
 * The two modes share one form and differ only in wording, because they are
 * the same task; a separate "register" screen would be a second thing to
 * learn for a moment that happens exactly once.
 */
export function Login(): React.ReactElement {
  const bootstrap = useBootstrap();
  const login = useLogin();
  const register = useRegister();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (bootstrap.isLoading) return <Loading label="Checking setup…" />;

  const needsOwner = bootstrap.data?.needsOwner ?? false;
  const signupsAllowed = bootstrap.data?.signupsAllowed ?? false;
  const pending = login.isPending || register.isPending;

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    try {
      if (needsOwner) await register.mutateAsync({ email, password });
      else await login.mutateAsync({ email, password });
      navigate({ to: '/' });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Something went wrong');
    }
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-grouped px-5 py-10">
      <div className="w-full max-w-[22rem]">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-tint text-tint-fg shadow-card">
            <Logo size={28} />
          </div>
          <h1 className="text-title-1 text-label">Dogear</h1>
          <p className="mt-1.5 text-subhead text-label-2">
            {needsOwner ? 'Create the owner account to get started.' : 'Sign in to your library.'}
          </p>
        </div>

        <form onSubmit={submit} className="inset-group p-4">
          <div className="space-y-3">
            <Field
              id="email"
              label="Email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={setEmail}
              required
            />
            <Field
              id="password"
              label="Password"
              hint={needsOwner ? 'At least 8 characters' : undefined}
              type="password"
              autoComplete={needsOwner ? 'new-password' : 'current-password'}
              value={password}
              onChange={setPassword}
              required
              minLength={8}
            />
          </div>

          {error ? (
            <p role="alert" className="mt-3 flex items-start gap-1.5 text-footnote text-danger">
              <span className="mt-px shrink-0">
                <Icon name="warning" size={14} />
              </span>
              {error}
            </p>
          ) : null}

          <Button type="submit" variant="filled" size="lg" disabled={pending} className="mt-4 w-full">
            {pending ? 'One moment…' : needsOwner ? 'Create owner account' : 'Sign in'}
          </Button>
        </form>

        {!needsOwner && signupsAllowed ? (
          <p className="mt-4 text-center text-footnote text-label-2">
            Registration is open —{' '}
            <button
              type="button"
              className="font-550 text-tint underline underline-offset-2"
              onClick={() => {
                setError(null);
                void register
                  .mutateAsync({ email, password })
                  .then(() => navigate({ to: '/' }))
                  .catch((err: unknown) =>
                    setError(err instanceof ApiClientError ? err.message : 'Registration failed')
                  );
              }}
            >
              create an account
            </button>{' '}
            with the details above.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Field({
  id,
  label,
  hint,
  type,
  value,
  onChange,
  autoComplete,
  required,
  minLength,
}: {
  id: string;
  label: string;
  hint?: string;
  type: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  required?: boolean;
  minLength?: number;
}): React.ReactElement {
  return (
    <div>
      <label htmlFor={id} className="flex items-baseline justify-between gap-2 pb-1">
        <span className="text-footnote font-550 text-label-2">{label}</span>
        {hint ? <span className="text-caption text-label-3">{hint}</span> : null}
      </label>
      <input
        id={id}
        type={type}
        required={required}
        minLength={minLength}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md bg-fill-3 px-3 py-2.5 text-body text-label"
      />
    </div>
  );
}
