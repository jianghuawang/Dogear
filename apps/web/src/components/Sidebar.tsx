import React from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useCounts, useLogout, useMe } from '../queries';
import { cn } from '../util';

function NavRow({
  to,
  label,
  count,
  icon,
}: {
  to: string;
  label: string;
  count?: number;
  icon: string;
}): React.ReactElement {
  return (
    <Link
      to={to}
      className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-sm text-stone-600 hover:bg-stone-200/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:text-stone-300 dark:hover:bg-stone-800 [&.active]:bg-stone-200 [&.active]:font-medium [&.active]:text-stone-900 dark:[&.active]:bg-stone-800 dark:[&.active]:text-stone-100"
      activeOptions={{ exact: true }}
    >
      <span className="flex items-center gap-2">
        <span aria-hidden className="w-4 text-center">{icon}</span>
        {label}
      </span>
      {count !== undefined ? <span className="text-xs tabular-nums text-stone-400">{count}</span> : null}
    </Link>
  );
}

export function Sidebar({ onClose }: { onClose?: () => void }): React.ReactElement {
  const counts = useCounts();
  const me = useMe();
  const logout = useLogout();
  const navigate = useNavigate();

  return (
    <nav className="flex h-full flex-col gap-1 p-3" aria-label="Library">
      <div className="mb-2 flex items-center justify-between px-2">
        <Link to="/" className="text-base font-semibold tracking-tight text-stone-900 dark:text-stone-100">
          🐾 Dogear
        </Link>
        {onClose ? (
          <button type="button" onClick={onClose} aria-label="Close menu" className="text-stone-500 md:hidden">
            ✕
          </button>
        ) : null}
      </div>

      <NavRow to="/" label="Inbox" icon="📥" count={counts.data?.inbox} />
      <NavRow to="/archive" label="Archive" icon="🗄" count={counts.data?.archive} />
      <NavRow to="/favorites" label="Favorites" icon="⭐" count={counts.data?.favorites} />

      {counts.data && counts.data.tags.length > 0 ? (
        <div className="mt-4">
          <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-stone-400">Tags</p>
          {counts.data.tags.map((t) => (
            <Link
              key={t.name}
              to="/tag/$name"
              params={{ name: t.name }}
              className={cn(
                'flex items-center justify-between rounded-md px-2.5 py-1 text-sm text-stone-600 hover:bg-stone-200/60',
                'dark:text-stone-300 dark:hover:bg-stone-800 [&.active]:bg-stone-200 dark:[&.active]:bg-stone-800'
              )}
            >
              <span className="truncate"># {t.name}</span>
              <span className="text-xs tabular-nums text-stone-400">{t.count}</span>
            </Link>
          ))}
        </div>
      ) : null}

      <div className="mt-auto border-t border-stone-200 pt-2 dark:border-stone-700">
        <NavRow to="/settings" label="Settings" icon="⚙️" />
        <button
          type="button"
          onClick={() => logout.mutateAsync().then(() => navigate({ to: '/login' }))}
          className="mt-1 w-full rounded-md px-2.5 py-1.5 text-left text-sm text-stone-500 hover:bg-stone-200/60 dark:text-stone-400 dark:hover:bg-stone-800"
        >
          Sign out{me.data ? ` (${me.data.email})` : ''}
        </button>
      </div>
    </nav>
  );
}
