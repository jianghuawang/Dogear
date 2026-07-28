import React from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useCounts, useLogout, useMe } from '../queries';
import { Icon, type IconName } from './ui/Icon';
import { Logo } from './ui/Logo';
import { IconButton, usePressFeedback } from './ui/Controls';
import { cn } from '../util';

/**
 * Library navigation.
 *
 * Rows are named for what they contain — Inbox, Archive, Favorites — rather
 * than a vague umbrella, because specific labels are what make a destination
 * predictable before you tap it.
 */

function NavRow({
  to,
  label,
  count,
  icon,
  params,
  onNavigate,
}: {
  to: string;
  label: string;
  count?: number;
  icon: IconName;
  params?: Record<string, string>;
  onNavigate?: () => void;
}): React.ReactElement {
  const { ref, pressProps } = usePressFeedback<HTMLAnchorElement>({ scale: 0.975 });
  return (
    <Link
      ref={ref}
      to={to}
      params={params}
      onClick={onNavigate}
      activeOptions={{ exact: true }}
      {...pressProps}
      className={cn(
        'flex min-h-[38px] items-center gap-2.5 rounded-md px-2.5 text-subhead text-label-2 transition-colors',
        'hover:bg-fill-3',
        '[&.active]:bg-fill-2 [&.active]:font-550 [&.active]:text-label [&.active]:[--icon-tint:1]'
      )}
    >
      <span className="text-label-3 [.active_&]:text-tint">
        <Icon name={icon} size={19} />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && count > 0 ? (
        <span className="shrink-0 text-caption tabular-nums text-label-3">{count}</span>
      ) : null}
    </Link>
  );
}

export function Sidebar({ onClose }: { onClose?: () => void }): React.ReactElement {
  const counts = useCounts();
  const me = useMe();
  const logout = useLogout();
  const navigate = useNavigate();

  return (
    <nav
      data-scroll
      className="flex h-full flex-col overflow-y-auto px-2.5 pb-safe-b pt-safe-t"
      aria-label="Library"
    >
      <div className="flex items-center justify-between gap-2 px-1.5 pb-1 pt-3">
        <Link to="/" onClick={onClose} className="flex items-center gap-2 rounded-md py-1 text-title-3 text-label">
          <Logo size={21} className="text-tint" />
          Dogear
        </Link>
        {onClose ? (
          <IconButton label="Close navigation" onClick={onClose} className="md:hidden">
            <Icon name="close" size={18} />
          </IconButton>
        ) : null}
      </div>

      <div className="mt-2 space-y-0.5">
        <NavRow to="/" label="Inbox" icon="inbox" count={counts.data?.inbox} onNavigate={onClose} />
        <NavRow to="/archive" label="Archive" icon="archive" count={counts.data?.archive} onNavigate={onClose} />
        <NavRow to="/favorites" label="Favorites" icon="star" count={counts.data?.favorites} onNavigate={onClose} />
      </div>

      {counts.data && counts.data.tags.length > 0 ? (
        <div className="mt-6">
          <h2 className="px-2.5 pb-1.5 text-caption-2 font-650 uppercase tracking-[0.06em] text-label-3">Tags</h2>
          <div className="space-y-0.5">
            {counts.data.tags.map((t) => (
              <NavRow
                key={t.name}
                to="/tag/$name"
                params={{ name: t.name }}
                label={t.name}
                icon="tag"
                count={t.count}
                onNavigate={onClose}
              />
            ))}
          </div>
        </div>
      ) : null}

      <div className="mt-auto space-y-0.5 pb-2 pt-4">
        <NavRow to="/settings" label="Settings" icon="gear" onNavigate={onClose} />
        <button
          type="button"
          onClick={() => logout.mutateAsync().then(() => navigate({ to: '/login' }))}
          className="flex min-h-[38px] w-full items-center gap-2.5 rounded-md px-2.5 text-left text-subhead text-label-2 transition-colors hover:bg-fill-3"
        >
          <span className="text-label-3">
            <Icon name="external" size={19} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate">Sign out</span>
            {me.data ? <span className="block truncate text-caption-2 text-label-3">{me.data.email}</span> : null}
          </span>
        </button>
      </div>
    </nav>
  );
}
