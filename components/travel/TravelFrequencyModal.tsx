'use client';

import { useEffect, useMemo, useState } from 'react';
import EmployeePicker, { TextSuggestInput, type EmployeeSelection } from '@/components/EmployeePicker';
import type { TravelFrequencyComputedRow, TravelFrequencyKind } from '@/lib/travel-frequency';
import { isTravelDependantMatricule } from '@/lib/travel-people';
import type { Employee } from '@/lib/types';

interface Props {
  open: boolean;
  year: number;
  employees: Employee[];
  extraEmployees: Employee[];
  editing: TravelFrequencyComputedRow | null;
  parentOptions: TravelFrequencyComputedRow[];
  costCenterSuggestions: string[];
  onClose: () => void;
  onSaved: () => void;
}

export default function TravelFrequencyModal({
  open,
  year,
  employees,
  extraEmployees,
  editing,
  parentOptions,
  costCenterSuggestions,
  onClose,
  onSaved,
}: Props) {
  const [selection, setSelection] = useState<EmployeeSelection | null>(null);
  const [costCenter, setCostCenter] = useState('');
  const [destination, setDestination] = useState('');
  const [totalBillets, setTotalBillets] = useState(1);
  const [kind, setKind] = useState<TravelFrequencyKind>('agent');
  const [parentId, setParentId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allPeople = useMemo(
    () => {
      const seen = new Set(employees.map((item) => item.matricule));
      return [...employees, ...extraEmployees.filter((item) => !seen.has(item.matricule))];
    },
    [employees, extraEmployees],
  );

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setSelection({
        matricule: editing.matricule,
        nom: editing.nom,
        departement: '',
      });
      setCostCenter(editing.costCenter);
      setDestination(editing.destination);
      setTotalBillets(editing.totalBillets);
      setKind(editing.kind);
      setParentId(editing.parentId ?? '');
      setError(null);
      return;
    }
    setSelection(null);
    setCostCenter('');
    setDestination('');
    setTotalBillets(1);
    setKind('agent');
    setParentId('');
    setError(null);
  }, [open, editing]);

  if (!open) return null;

  const handleSelect = (value: EmployeeSelection | null) => {
    setSelection(value);
    if (!value) return;
    const full = allPeople.find((item) => item.matricule === value.matricule);
    const isDependant = isTravelDependantMatricule(value.matricule)
      || /^(conjoint|enfant|époux|épouse|fils|fille)/i.test(full?.jobTitle ?? '');
    if (isDependant) {
      setKind('dependant');
      const family = (full?.company || '').trim().toLowerCase();
      const parent = parentOptions.find((row) => {
        const agent = row.nom.trim().toLowerCase();
        if (!family || !agent) return false;
        return family === agent || family.includes(agent) || agent.includes(family);
      });
      if (parent) {
        setParentId(parent.id);
        setCostCenter(parent.costCenter);
        if (!destination.trim()) setDestination(parent.destination);
      } else if (full?.centreCout) {
        setCostCenter(full.centreCout);
      }
    } else {
      setKind('agent');
      setCostCenter(full?.centreCout?.trim() || costCenter);
    }
  };

  const submit = async () => {
    const nom = selection?.nom.trim() ?? '';
    if (!nom) {
      setError('Sélectionnez un agent ou un dépendant');
      return;
    }
    if (!destination.trim()) {
      setError('Indiquez la destination (pays / ville de rattachement)');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        id: editing?.id,
        year,
        matricule: selection?.matricule ?? '',
        nom,
        costCenter,
        destination,
        totalBillets,
        kind,
        parentId: kind === 'dependant' ? parentId || undefined : undefined,
      };
      const res = await fetch('/api/protocol/voyages/frequency', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Enregistrement impossible');
        return;
      }
      onSaved();
      onClose();
    } catch {
      setError('Enregistrement impossible');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay open" onClick={onClose}>
      <div
        className="modal modal-lg modal-form travel-frequency-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="travel-frequency-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <h3 id="travel-frequency-modal-title">
            {editing ? 'Modifier la fréquence' : `Ajouter une fréquence ${year}`}
          </h3>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer">
            ×
          </button>
        </div>
        <div className="modal-body">
          <p className="form-hint">
            Une seule ligne par personne : une nouvelle destination met à jour la fiche
            (destinations séparées par des virgules). Le solde = total billet − utilisé.
          </p>
          <div className="form-group">
            <label>Agent / dépendant</label>
            <EmployeePicker
              employees={employees}
              extraEmployees={extraEmployees}
              value={selection}
              onChange={handleSelect}
              required
              placeholder="Rechercher un agent ou un dépendant"
            />
          </div>
          <div className="form-grid">
            <div className="form-group">
              <label htmlFor="freqKind">Type</label>
              <select
                id="freqKind"
                value={kind}
                onChange={(event) => setKind(event.target.value === 'dependant' ? 'dependant' : 'agent')}
              >
                <option value="agent">Expatrié / agent</option>
                <option value="dependant">Dépendant</option>
              </select>
            </div>
            {kind === 'dependant' ? (
              <div className="form-group">
                <label htmlFor="freqParent">Rattaché à</label>
                <select
                  id="freqParent"
                  value={parentId}
                  onChange={(event) => {
                    const next = event.target.value;
                    setParentId(next);
                    const parent = parentOptions.find((row) => row.id === next);
                    if (parent) {
                      setCostCenter(parent.costCenter);
                      if (!destination.trim()) setDestination(parent.destination);
                    }
                  }}
                >
                  <option value="">—</option>
                  {parentOptions.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.nom} {row.matricule ? `(${row.matricule})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="form-group">
                <label htmlFor="freqCostCenter">Cost center</label>
                <TextSuggestInput
                  id="freqCostCenter"
                  value={costCenter}
                  onChange={(value) => {
                    const sep = value.indexOf(' — ');
                    setCostCenter(sep > 0 ? value.slice(0, sep).trim() : value.trim());
                  }}
                  suggestions={costCenterSuggestions}
                  placeholder="Rechercher un centre de coût"
                />
              </div>
            )}
          </div>
          {kind === 'dependant' ? (
            <div className="form-grid">
              <div className="form-group">
                <label htmlFor="freqCostCenter">Cost center</label>
                <TextSuggestInput
                  id="freqCostCenter"
                  value={costCenter}
                  onChange={(value) => {
                    const sep = value.indexOf(' — ');
                    setCostCenter(sep > 0 ? value.slice(0, sep).trim() : value.trim());
                  }}
                  suggestions={costCenterSuggestions}
                  placeholder="Rechercher un centre de coût"
                />
              </div>
              <div className="form-group">
                <label htmlFor="freqDestination">Destination</label>
                <input
                  id="freqDestination"
                  required
                  value={destination}
                  onChange={(event) => setDestination(event.target.value)}
                  placeholder="Nairobi, Cameroun…"
                />
              </div>
            </div>
          ) : (
            <div className="form-grid">
              <div className="form-group">
                <label htmlFor="freqDestination">Destination</label>
                <input
                  id="freqDestination"
                  required
                  value={destination}
                  onChange={(event) => setDestination(event.target.value)}
                  placeholder="Nairobi, Cameroun…"
                />
              </div>
              <div className="form-group">
                <label htmlFor="freqTotal">Fréquence (total billets {year})</label>
                <input
                  id="freqTotal"
                  type="number"
                  min={0}
                  step={1}
                  value={totalBillets}
                  onChange={(event) => setTotalBillets(Number(event.target.value) || 0)}
                />
              </div>
            </div>
          )}
          {kind === 'dependant' ? (
            <div className="form-group">
              <label htmlFor="freqTotal">Fréquence (total billets {year})</label>
              <input
                id="freqTotal"
                type="number"
                min={0}
                step={1}
                value={totalBillets}
                onChange={(event) => setTotalBillets(Number(event.target.value) || 0)}
              />
            </div>
          ) : null}
          {error ? <div className="alert alert-danger">{error}</div> : null}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void submit()}>
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
}
