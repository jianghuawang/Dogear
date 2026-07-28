import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useSearch } from '../queries';
import { Layer } from './ui/Layer';
import { Icon, type IconName } from './ui/Icon';
import { Spinner } from './States';
import { cn } from '../util';

/**
 * Search and commands.
 *
 * Presented as a glass surface that materialises — blur and scale arriving
 * together — rather than a plain opacity fade, so it reads as a real panel
 * settling above the page instead of a rectangle switching on.
 */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }): React.ReactElement | null {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const navigate = useNavigate();
  const search = useSearch(q);

  const commands: Array<{ id: string; label: string; icon: IconName; run: () => void }> = [
    { id: 'inbox', label: 'Go to Inbox', icon: 'inbox', run: () => navigate({ to: '/' }) },
    { id: 'archive', label: 'Go to Archive', icon: 'archive', run: () => navigate({ to: '/archive' }) },
    { id: 'favorites', label: 'Go to Favorites', icon: 'star', run: () => navigate({ to: '/favorites' }) },
    { id: 'settings', label: 'Go to Settings', icon: 'gear', run: () => navigate({ to: '/settings' }) },
  ].filter((cmd) => cmd.label.toLowerCase().includes(q.toLowerCase()));

  const results = search.data?.results ?? [];
  const total = results.length + commands.length;

  useEffect(() => {
    if (open) {
      setQ('');
      setSel(0);
      // Focus after the surface has been placed, so the caret doesn't drag
      // the layout around during the entrance.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => setSel(0), [q]);

  // Keep the active option in view while arrowing through a long list.
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const activate = (index: number): void => {
    if (index < results.length) {
      const r = results[index];
      if (r) {
        onClose();
        navigate({ to: '/read/$itemId', params: { itemId: String(r.item.id) } });
      }
      return;
    }
    const cmd = commands[index - results.length];
    if (cmd) {
      onClose();
      cmd.run();
    }
  };

  return (
    <Layer
      open={open}
      onClose={onClose}
      kind="modal"
      label="Search and commands"
      autoFocus={false}
      unstyled
      containerClassName="items-start justify-center p-4 pt-[10vh]"
      className="w-full max-w-xl overflow-hidden rounded-xl shadow-modal material-thick"
    >
      <div className="flex items-center gap-2.5 px-4 hairline-b">
        <span className="text-label-3">
          <Icon name="search" size={18} />
        </span>
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => (total === 0 ? 0 : (s + 1) % total));
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => (total === 0 ? 0 : (s - 1 + total) % total));
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              activate(sel);
            }
          }}
          placeholder="Search your library or jump to a page…"
          aria-label="Search"
          role="combobox"
          aria-expanded
          aria-controls="palette-results"
          className="w-full bg-transparent py-3.5 text-body text-label outline-none placeholder:text-label-3"
        />
        {search.isFetching ? (
          <span className="text-label-3">
            <Spinner size={15} />
          </span>
        ) : null}
      </div>

      <ul ref={listRef} id="palette-results" className="max-h-[52vh] overflow-y-auto p-1.5" role="listbox">
        {results.length > 0 ? <GroupLabel>Library</GroupLabel> : null}
        {results.map((r, i) => (
          <li key={`r-${r.item.id}`} role="option" aria-selected={sel === i} data-active={sel === i}>
            <button
              type="button"
              onClick={() => activate(i)}
              onMouseMove={() => setSel(i)}
              className={cn(
                'flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors',
                sel === i ? 'bg-tint/12' : 'hover:bg-fill-3'
              )}
            >
              <span className={cn('mt-0.5 shrink-0', sel === i ? 'text-tint' : 'text-label-3')}>
                <Icon name={r.item.type === 'thread' ? 'thread' : 'document'} size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-subhead font-550 text-label">{r.item.title}</span>
                <span className="block truncate text-caption text-label-2">
                  {r.snippet.map((p, j) =>
                    p.highlighted ? (
                      <mark key={j} className="rounded-[3px] bg-tint/25 px-0.5 text-label">
                        {p.text}
                      </mark>
                    ) : (
                      <React.Fragment key={j}>{p.text}</React.Fragment>
                    )
                  )}
                </span>
              </span>
            </button>
          </li>
        ))}

        {commands.length > 0 ? <GroupLabel>Go to</GroupLabel> : null}
        {commands.map((cmd, ci) => {
          const i = results.length + ci;
          return (
            <li key={cmd.id} role="option" aria-selected={sel === i} data-active={sel === i}>
              <button
                type="button"
                onClick={() => activate(i)}
                onMouseMove={() => setSel(i)}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-subhead transition-colors',
                  sel === i ? 'bg-tint/12 text-label' : 'text-label-2 hover:bg-fill-3'
                )}
              >
                <span className={cn('shrink-0', sel === i ? 'text-tint' : 'text-label-3')}>
                  <Icon name={cmd.icon} size={17} />
                </span>
                {cmd.label}
              </button>
            </li>
          );
        })}

        {q && !search.isFetching && total === 0 ? (
          <li className="px-3 py-8 text-center text-subhead text-label-3">No results for “{q}”</li>
        ) : null}
      </ul>
    </Layer>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <li className="px-2.5 pb-1 pt-2 text-caption-2 font-650 uppercase tracking-[0.06em] text-label-3" aria-hidden>
      {children}
    </li>
  );
}
