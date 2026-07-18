import React, { useState } from 'react';
import type { AnnotationResponse } from '@dogear/shared';
import { useDeleteAnnotation, useUpdateAnnotation } from '../lib/annotation-queries';
import { HIGHLIGHT_COLORS } from './SelectionToolbar';
import { cn } from '../util';

/**
 * Annotations sidebar (requirement 10): every highlight and note with
 * jump-to and orphan state.
 */
export function AnnotationsPanel({
  itemId,
  annotations,
  onJump,
  onClose,
}: {
  itemId: number;
  annotations: AnnotationResponse[];
  onJump: (a: AnnotationResponse) => void;
  onClose: () => void;
}): React.ReactElement {
  const del = useDeleteAnnotation(itemId);
  const update = useUpdateAnnotation(itemId);
  const [editing, setEditing] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  return (
    <aside
      aria-label="Annotations"
      className="fixed inset-y-0 right-0 z-30 w-80 max-w-full overflow-y-auto border-l border-stone-200 bg-white p-4 shadow-2xl dark:border-stone-700 dark:bg-stone-900"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">Annotations ({annotations.length})</h2>
        <button type="button" onClick={onClose} aria-label="Close annotations" className="rounded px-2 text-stone-400 hover:text-stone-600">
          ✕
        </button>
      </div>
      {annotations.length === 0 ? (
        <p className="text-xs text-stone-400">Select text in the reader to highlight or add a note.</p>
      ) : null}
      <ul className="space-y-3">
        {annotations.map((a) => (
          <li key={a.id} className={cn('rounded-lg border p-3', a.orphaned ? 'border-red-300 bg-red-50/50 dark:border-red-800 dark:bg-red-900/10' : 'border-stone-200 dark:border-stone-700')}>
            <button type="button" onClick={() => onJump(a)} disabled={a.orphaned} className="block w-full text-left">
              <span
                className="block border-l-4 pl-2 text-xs text-stone-700 dark:text-stone-300"
                style={{ borderColor: HIGHLIGHT_COLORS[a.color] }}
              >
                {a.anchor.kind === 'textQuote' ? a.anchor.exact.slice(0, 200) : a.anchor.exact.slice(0, 200)}
              </span>
            </button>
            {a.orphaned ? (
              <p className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400" role="note">
                Orphaned — the source text changed and this annotation no longer anchors.
              </p>
            ) : null}
            {editing === a.id ? (
              <form
                className="mt-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  update.mutate({ id: a.id, body: { note: noteDraft || null } });
                  setEditing(null);
                }}
              >
                <textarea
                  autoFocus
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  rows={3}
                  className="w-full rounded border border-stone-300 bg-transparent p-1.5 text-xs dark:border-stone-600"
                />
                <div className="mt-1 flex justify-end gap-2">
                  <button type="button" onClick={() => setEditing(null)} className="text-[11px] text-stone-400">
                    Cancel
                  </button>
                  <button type="submit" className="rounded bg-amber-600 px-2 py-0.5 text-[11px] font-medium text-white">
                    Save
                  </button>
                </div>
              </form>
            ) : a.note ? (
              <p className="mt-1.5 whitespace-pre-wrap text-xs text-stone-500 dark:text-stone-400">{a.note}</p>
            ) : null}
            <div className="mt-2 flex gap-3 text-[11px] text-stone-400">
              <button
                type="button"
                onClick={() => {
                  setEditing(a.id);
                  setNoteDraft(a.note ?? '');
                }}
                className="hover:text-stone-600"
              >
                {a.note ? 'Edit note' : 'Add note'}
              </button>
              <button type="button" onClick={() => del.mutate(a.id)} className="hover:text-red-500">
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}
