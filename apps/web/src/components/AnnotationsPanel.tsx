import React, { useState } from 'react';
import type { AnnotationResponse } from '@dogear/shared';
import { useDeleteAnnotation, useUpdateAnnotation } from '../lib/annotation-queries';
import { HIGHLIGHT_COLORS } from './SelectionToolbar';
import { Layer, LayerHeader, useDialogIds } from './ui/Layer';
import { Button } from './ui/Controls';
import { Icon } from './ui/Icon';
import { useIsCompact } from '../lib/use-media';
import { cn } from '../util';

/**
 * Every highlight and note for an item.
 *
 * This is a *parallel* task, not a modal one: on a wide screen it sits beside
 * the article with no dimming scrim, so reading and reviewing stay in the
 * same flow. On a compact screen there is no room to sit beside anything, so
 * it becomes a sheet you can throw away with a flick.
 */
export function AnnotationsPanel({
  open,
  itemId,
  annotations,
  onJump,
  onClose,
}: {
  open: boolean;
  itemId: number;
  annotations: AnnotationResponse[];
  onJump: (a: AnnotationResponse) => void;
  onClose: () => void;
}): React.ReactElement {
  const del = useDeleteAnnotation(itemId);
  const update = useUpdateAnnotation(itemId);
  const [editing, setEditing] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const compact = useIsCompact();
  const { titleId } = useDialogIds();

  const body = (
    <>
      <LayerHeader title={`Annotations (${annotations.length})`} titleId={titleId} onClose={onClose} />
      <div data-scroll className={cn('overflow-y-auto px-3 pb-4', compact ? 'max-h-[70vh]' : 'h-[calc(100%-3.25rem)]')}>
        {annotations.length === 0 ? (
          <div className="px-2 py-10 text-center">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-fill-3 text-label-3">
              <Icon name="pencil" size={20} />
            </div>
            <p className="text-subhead text-label-2">Select any text to highlight it or attach a note.</p>
          </div>
        ) : null}

        <ul className="space-y-2">
          {annotations.map((a) => (
            <li
              key={a.id}
              className={cn(
                'rounded-lg p-3',
                a.orphaned ? 'bg-danger/8 shadow-[inset_0_0_0_1px_rgb(var(--c-danger)/0.3)]' : 'bg-fill-4'
              )}
            >
              <button
                type="button"
                onClick={() => onJump(a)}
                disabled={a.orphaned}
                className="block w-full text-left disabled:cursor-default"
              >
                <span
                  className="block border-l-[3px] pl-2.5 text-footnote text-label"
                  style={{ borderColor: HIGHLIGHT_COLORS[a.color] }}
                >
                  {a.anchor.exact.slice(0, 200)}
                </span>
              </button>

              {a.orphaned ? (
                <p className="mt-2 flex items-start gap-1.5 text-caption text-danger" role="note">
                  <span className="mt-px shrink-0">
                    <Icon name="warning" size={13} />
                  </span>
                  The source text changed, so this no longer anchors anywhere.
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
                    onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                    rows={3}
                    aria-label="Note"
                    className="w-full resize-none rounded-md bg-fill-3 p-2 text-footnote text-label outline-none"
                  />
                  <div className="mt-1.5 flex justify-end gap-1">
                    <Button size="sm" variant="plain" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                    <Button size="sm" type="submit" variant="filled">
                      Save
                    </Button>
                  </div>
                </form>
              ) : a.note ? (
                <p className="mt-2 whitespace-pre-wrap text-footnote text-label-2">{a.note}</p>
              ) : null}

              {editing === a.id ? null : (
                <div className="mt-2 flex gap-1">
                  <Button
                    size="sm"
                    variant="plain-muted"
                    className="px-2"
                    onClick={() => {
                      setEditing(a.id);
                      setNoteDraft(a.note ?? '');
                    }}
                  >
                    {a.note ? 'Edit note' : 'Add note'}
                  </Button>
                  <Button
                    size="sm"
                    variant="plain-danger"
                    className="px-2"
                    onClick={() => del.mutate(a.id)}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </>
  );

  return (
    <Layer
      open={open}
      onClose={onClose}
      kind={compact ? 'sheet' : 'panel'}
      side="right"
      labelledBy={titleId}
      // No scrim on the desktop panel: it runs alongside reading rather than
      // interrupting it. The sheet does dim, because it covers the article.
      backdrop={compact ? 'dim' : 'none'}
      autoFocus={false}
    >
      {body}
    </Layer>
  );
}
