import React, { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useBootstrap, useLogin, useRegister } from '../queries';
import { ApiClientError } from '../api';
import { Loading } from '../components/States';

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
  const mode = needsOwner ? 'register' : 'login';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (mode === 'register') {
        await register.mutateAsync({ email, password });
      } else {
        await login.mutateAsync({ email, password });
      }
      navigate({ to: '/' });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Something went wrong');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-stone-100 px-4 dark:bg-stone-950">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">🐾 Dogear</h1>
          <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">
            {needsOwner ? 'Welcome! Create the owner account to get started.' : 'Sign in to your library.'}
          </p>
        </div>
        <form onSubmit={submit} className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-sm dark:border-stone-700 dark:bg-stone-900">
          <div>
            <label htmlFor="email" className="block text-xs font-medium text-stone-500 dark:text-stone-400">
              Email
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-md border border-stone-300 bg-transparent px-3 py-2 text-sm text-stone-900 focus:border-amber-500 focus:outline-none dark:border-stone-600 dark:text-stone-100"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-xs font-medium text-stone-500 dark:text-stone-400">
              Password {needsOwner ? '(min 8 characters)' : ''}
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={8}
              autoComplete={needsOwner ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-md border border-stone-300 bg-transparent px-3 py-2 text-sm text-stone-900 focus:border-amber-500 focus:outline-none dark:border-stone-600 dark:text-stone-100"
            />
          </div>
          {error ? (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={login.isPending || register.isPending}
            className="w-full rounded-md bg-amber-600 py-2 text-sm font-medium text-white hover:bg-amber-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-60"
          >
            {needsOwner ? 'Create owner account' : 'Sign in'}
          </button>
          {!needsOwner && signupsAllowed ? (
            <p className="text-center text-xs text-stone-400">
              New here? Registration is open — use any email and password to{' '}
              <button type="button" className="underline" onClick={(e) => { e.preventDefault(); void register.mutateAsync({ email, password }).then(() => navigate({ to: '/' })).catch((err: unknown) => setError(err instanceof ApiClientError ? err.message : 'Registration failed')); }}>
                register
              </button>
              .
            </p>
          ) : null}
        </form>
      </div>
    </div>
  );
}
