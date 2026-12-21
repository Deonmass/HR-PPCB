'use client';

import { useEffect, useRef } from 'react';

export function SelectAllCheckbox({
  checked,
  indeterminate,
  label,
  onChange,
}: {
  checked: boolean;
  indeterminate: boolean;
  label: string;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      aria-label={label}
      onChange={onChange}
    />
  );
}

export default function ProtocolTableBulkBar({
  count,
  busy,
  progress,
  onDelete,
}: {
  count: number;
  busy: boolean;
  progress: { current: number; total: number } | null;
  onDelete: () => void;
}) {
  const pct = progress && progress.total
    ? Math.round((progress.current / progress.total) * 100)
    : 0;
  return (
    <div className="charroi-voyage-bulk protocol-voyage-bulk" aria-live="polite">
      <span className="charroi-voyage-bulk-count">
        {count} sélectionné{count > 1 ? 's' : ''}
      </span>
      {progress ? (
        <div
          className="protocol-voyage-bulk-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label="Suppression en cours"
        >
          <div className="progress-bar">
            <div className="progress-fill high" style={{ width: `${pct}%` }} />
          </div>
          <span className="progress-pct">{pct}%</span>
        </div>
      ) : (
        <button type="button" className="btn btn-sm btn-outline" disabled={busy} onClick={onDelete}>
          Supprimer
        </button>
      )}
    </div>
  );
}
