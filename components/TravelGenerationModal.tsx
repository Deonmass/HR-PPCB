'use client';

import { useEffect, useState } from 'react';

export interface GenerationStep {
  id: string;
  label: string;
}

interface Props {
  open: boolean;
  steps: GenerationStep[];
  activeStepIndex: number;
  stepProgress: number[];
  complete: boolean;
  error: string | null;
  downloading?: boolean;
  downloadProgress?: number;
  onClose: () => void;
}

export default function TravelGenerationModal({
  open,
  steps,
  activeStepIndex,
  stepProgress,
  complete,
  error,
  downloading = false,
  downloadProgress = 0,
  onClose,
}: Props) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(open);
  }, [open]);

  if (!visible) return null;

  const renderMeter = (label: string, progress: number, spinning: boolean, done: boolean) => (
    <>
      <div className="travel-generation-step-head">
        <span className="travel-generation-step-label">{label}</span>
        <span className="travel-generation-step-pct">
          {spinning && <span className="travel-generation-step-spinner" aria-hidden="true" />}
          {Math.round(progress)}%
        </span>
      </div>
      <div className="progress-bar travel-generation-progress">
        <div
          className={`progress-fill high${done ? ' complete' : ''}`}
          style={{ width: `${Math.min(progress, 100)}%` }}
        />
        {spinning && (
          <span
            className="travel-generation-progress-knob"
            style={{ left: `${Math.min(Math.max(progress, 0), 100)}%` }}
          >
            <span className="travel-generation-step-spinner" aria-hidden="true" />
          </span>
        )}
      </div>
    </>
  );

  return (
    <div className="modal-overlay travel-generation-overlay">
      <div className="modal travel-generation-modal" role="dialog" aria-modal="true">
        <div className="modal-header">
          <h3>
            {complete
              ? 'Génération terminée'
              : downloading
                ? 'Téléchargement'
                : 'Génération des fichiers'}
          </h3>
          {(complete || error) && (
            <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer">
              ×
            </button>
          )}
        </div>

        <div className="modal-body">
          {!complete && !error && (
            <p className="travel-generation-lead">
              {downloading
                ? 'Téléchargement du document…'
                : 'Veuillez patienter pendant la création des documents de voyage…'}
            </p>
          )}

          {error && <div className="alert alert-danger">{error}</div>}

          <ul className="travel-generation-steps">
            {steps.map((step, index) => {
              const progress = stepProgress[index] ?? 0;
              const isActive = !complete && !error && progress > 0 && progress < 100;
              const isDone = complete || progress >= 100;

              const spinning = !complete && !error && !isDone;

              return (
                <li
                  key={step.id}
                  className={`travel-generation-step${isActive ? ' active' : ''}${isDone ? ' done' : ''}`}
                >
                  {renderMeter(step.label, progress, spinning, isDone)}
                </li>
              );
            })}
            {downloading && (
              <li className={`travel-generation-step active${downloadProgress >= 100 ? ' done' : ''}`}>
                {renderMeter(
                  'Téléchargement',
                  downloadProgress,
                  !error && downloadProgress < 100,
                  downloadProgress >= 100,
                )}
              </li>
            )}
          </ul>

          {complete && (
            <p className="travel-generation-success">
              Les documents ont été générés et téléchargés dans votre dossier Téléchargements.
            </p>
          )}
        </div>

        {(complete || error) && (
          <div className="modal-footer">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Fermer
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
