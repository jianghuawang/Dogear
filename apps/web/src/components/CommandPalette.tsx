import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useSearch } from '../queries';
import { cn } from '../util';

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }): React.ReactElement | null {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const search = useSearch(q);

  const commands = [
    { id: 'inbox', label: 'Go to Inbox', run: () => navigate({ to: '/' }) },
    { id: 'archive', label: 'Go to Archive', run: () => navigate({ to: '/archive' }) },
    { id: 'favorites', label: 'Go to Favorites', run: () => navigate({ to: '/favorites' }) },
    { id: 'settings', label: 'Go to Settings', run: () => navigate({ to: '/settings' }) },
  ].filter((cmd) => cmd.label.toLowerCase().includes(q.toLowerCase()));

  const results = search.data?.results ?? [];
  const total = results.length + (q ? commands.length : commands.length);

  useEffect(() => {
    if (open) {
      setQ('');
      setSel(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => setSel(0), [q]);

  if (!open) return null;

  const activate = (index: number) => {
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
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-stone-200 bg-white shadow-2xl dark:border-stone-700 dark:bg-stone-900"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.min(s + 1, total - 1));
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(s - 1, 0));
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              activate(sel);
            }
          }}
          placeholder="Search your library or type a command…"
          aria-label="Search"
          className="w-full border-b border-stone-200 bg-transparent px-4 py-3 text-sm text-stone-900 outline-none placeholder:text-stone-400 dark:border-stone-700 dark:text-stone-100"
        />
        <ul className="max-h-[50vh] overflow-y-auto py-1" role="listbox">
          {results.map((r, i) => (
            <li key={`r-${r.item.id}`} role="option" aria-selected={sel === i}>
              <button
                type="button"
                onClick={() => activate(i)}
                onMouseEnter={() => setSel(i)}
                className={cn(
                  'block w-full px-4 py-2 text-left',
                  sel === i ? 'bg-amber-50 dark:bg-stone-800' : ''
                )}
              >
                <span className="block truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                  {r.item.type === 'thread' ? '🧵 ' : '📄 '}
                  {r.item.title}
                </span>
                <span className="block truncate text-xs text-stone-500 dark:text-stone-400">
                  {r.snippet.map((p, j) =>
                    p.highlighted ? (
                      <mark key={j} className="rounded bg-amber-200 px-0.5 dark:bg-amber-700/60 dark:text-stone-100">
                        {p.text}
                      </mark>
                    ) : (
                      <React.Fragment key={j}>{p.text}</React.Fragment>
                    )
                  )}
                </span>
              </button>
            </li>
          ))}
          {commands.map((cmd, ci) => {
            const i = results.length + ci;
            return (
              <li key={cmd.id} role="option" aria-selected={sel === i}>
                <button
                  type="button"
                  onClick={() => activate(i)}
                  onMouseEnter={() => setSel(i)}
                  className={cn('block w-full px-4 py-2 text-left text-sm text-stone-700 dark:text-stone-300', sel === i ? 'bg-amber-50 dark:bg-stone-800' : '')}
                >
                  <span aria-hidden>⌘ </span>
                  {cmd.label}
                </button>
              </li>
            );
          })}
          {q && !search.isLoading && results.length === 0 && commands.length === 0 ? (
            <li className="px-4 py-6 text-center text-sm text-stone-400">No results for “{q}”</li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
