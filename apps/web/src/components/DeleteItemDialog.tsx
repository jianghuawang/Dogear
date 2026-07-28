import React from 'react';
import { Layer, useDialogIds } from './ui/Layer';
import { Button } from './ui/Controls';
import { Icon } from './ui/Icon';

/**
 * Deletion confirmation.
 *
 * A confirmation is spent here because the action is genuinely irreversible —
 * the archived copy, highlights, notes and downloaded assets all go with it.
 * Reversible actions (archive, favourite) deliberately get no dialog; asking
 * every time is what trains people to click through the one that matters.
 */
export function DeleteItemDialog({
  open,
  title,
  pending,
  error,
  onConfirm,
  onClose,
  returnFocusRef,
}: {
  open: boolean;
  title: string;
  pending: boolean;
  error: unknown;
  onConfirm: () => void;
  onClose: () => void;
  /** Where focus goes on close, when the opener was a transient menu item. */
  returnFocusRef?: React.RefObject<HTMLElement>;
}): React.ReactElement {
  const { titleId, descriptionId } = useDialogIds();
  const errorMessage = error instanceof Error ? error.message : error ? 'Failed to delete this item.' : null;

  return (
    <Layer
      open={open}
      onClose={onClose}
      kind="modal"
      role="alertdialog"
      labelledBy={titleId}
      describedBy={descriptionId}
      // Never yank the surface away mid-request; the outcome must be shown.
      dismissible={!pending}
      returnFocusRef={returnFocusRef}
      className="max-w-[19rem]"
    >
      <div className="px-5 pb-4 pt-6 text-center">
        <div className="mx-auto mb-3.5 flex h-11 w-11 items-center justify-center rounded-full bg-danger/12 text-danger">
          <Icon name="trash" size={22} />
        </div>
        <h2 id={titleId} className="text-headline text-label">
          Delete permanently?
        </h2>
        <p id={descriptionId} className="mt-1.5 text-subhead text-label-2">
          “{title}” and its saved copy, highlights, notes and downloaded images will be removed. This cannot be undone.
        </p>
        {errorMessage ? (
          <p className="mt-3 text-footnote text-danger" role="alert">
            {errorMessage}
          </p>
        ) : null}
      </div>

      {/* Cancel sits first and is the default focus: the safe path should be
          the easy one to hit. */}
      <div className="flex gap-2 px-4 pb-4">
        <Button variant="gray" className="flex-1" onClick={onClose} disabled={pending} autoFocus>
          Cancel
        </Button>
        <Button variant="destructive" className="flex-1" onClick={onConfirm} disabled={pending} feedback="error">
          {pending ? 'Deleting…' : 'Delete'}
        </Button>
      </div>
    </Layer>
  );
}
