'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ActionButtons from '@/components/ActionButtons';
import TravelFrequencyModal from '@/components/travel/TravelFrequencyModal';
import {
  frequencyTableDisplay,
  type TravelFrequencyComputedRow,
  type TravelFrequencyYearData,
} from '@/lib/travel-frequency';
import { confirmDelete, showError, showSuccess } from '@/lib/swal';
import type { Employee } from '@/lib/types';

interface Props {
  year: number;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  employees: Employee[];
  dependants: Employee[];
  costCenterSuggestions: string[];
}

export default function ProtocolFrequencyPanel({
  year,
  canCreate,
  canEdit,
  canDelete,
  employees,
  dependants,
  costCenterSuggestions,
}: Props) {
  const [data, setData] = useState<TravelFrequencyYearData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TravelFrequencyComputedRow | null>(null);
  const [search, setSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/protocol/voyages/frequency?year=${year}`);
      const json = await res.json();
      if (!res.ok) {
        setData(null);
        setError(json.error || 'Erreur de chargement');
        return;
      }
      setData(json as TravelFrequencyYearData);
    } catch {
      setData(null);
      setError('Erreur de chargement');
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = data?.rows ?? [];
  const parentOptions = useMemo(
    () => rows.filter((row) => row.kind === 'agent'),
    [rows],
  );
  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const display = frequencyTableDisplay(row, rows, employees);
      return [
        display.matricule,
        display.costCenter,
        display.agentNom,
        display.dependantNom,
        row.destination,
        row.nom,
      ].join(' ').toLowerCase().includes(q);
    });
  }, [employees, rows, search]);

  const importFrequency = async (file: File) => {
    setImporting(true);
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('year', String(year));
      const res = await fetch('/api/protocol/voyages/frequency/import', { method: 'POST', body });
      const json = await res.json().catch(() => ({})) as { error?: string; imported?: number; skipped?: number };
      if (!res.ok) {
        await showError(json.error || 'Import impossible');
        return;
      }
      await showSuccess(`Import fréquences : ${json.imported ?? 0} ligne(s), ${json.skipped ?? 0} ignorée(s)`);
      await load();
    } catch {
      await showError('Import impossible');
    } finally {
      setImporting(false);
      if (importRef.current) importRef.current.value = '';
    }
  };

  const handleDelete = async (row: TravelFrequencyComputedRow) => {
    const confirmed = await confirmDelete(
      'Supprimer cette fréquence ?',
      `${row.nom} — ${row.totalBillets} billet(s)`,
    );
    if (!confirmed) return;
    try {
      const res = await fetch(`/api/protocol/voyages/frequency?id=${encodeURIComponent(row.id)}`, {
        method: 'DELETE',
      });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) {
        await showError(json.error || 'Suppression impossible');
        return;
      }
      await load();
    } catch {
      await showError('Suppression impossible');
    }
  };

  return (
    <div className="protocol-voyage-frequency">
      <div className="protocol-voyage-frequency-actions">
        <input
          className="search-input"
          type="search"
          placeholder="Rechercher nom, matricule, destination…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {canCreate ? (
          <>
            <input
              ref={importRef}
              type="file"
              accept=".xlsx,.xls"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importFrequency(file);
              }}
            />
            <button
              type="button"
              className="btn btn-sm btn-with-icon"
              disabled={importing}
              title="Importer un Excel au format de l’onglet Fréquence"
              onClick={() => importRef.current?.click()}
            >
              {importing ? 'Import…' : 'Importer'}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setEditing(null);
                setModalOpen(true);
              }}
            >
              Ajouter une ligne
            </button>
          </>
        ) : null}
      </div>
      {error ? <div className="alert alert-danger">{error}</div> : null}
      {loading ? (
        <p className="text-muted">Chargement…</p>
      ) : rows.length === 0 ? (
        <p className="empty-state">Aucune fréquence pour {year}. Ajoutez une ligne pour définir le quota annuel.</p>
      ) : visibleRows.length === 0 ? (
        <p className="empty-state">Aucun résultat pour « {search} ».</p>
      ) : (
        <div className="table-wrap charroi-table-wrap protocol-voyage-frequency-table">
          <table className="data-table charroi-table protocol-voyage-table travel-frequency-table">
            <thead>
              <tr>
                <th>Sr</th>
                <th>Matricule</th>
                <th>Cost Center</th>
                <th>Nom</th>
                <th>Dépendants</th>
                <th>Destination</th>
                <th>Total billet</th>
                <th title="Voyages Protocol effectués sur la période">Utilisé</th>
                <th title="Formule : total − utilisé">Soldes</th>
                {(canEdit || canDelete) && <th />}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, index) => {
                const display = frequencyTableDisplay(row, rows, employees);
                return (
                  <tr key={row.id} className={row.kind === 'dependant' ? 'is-dependant-row' : undefined}>
                    <td>{index + 1}</td>
                    <td>{display.matricule || 'N/A'}</td>
                    <td>{display.costCenter || 'N/A'}</td>
                    <td>{display.agentNom}</td>
                    <td>
                      {display.dependantNom ? (
                        <span className="travel-frequency-dependant-name">{display.dependantNom}</span>
                      ) : '—'}
                    </td>
                    <td>{row.destination}</td>
                    <td>{row.totalBillets}</td>
                    <td title={row.formuleUtilise}>{row.utilise}</td>
                    <td title={row.formuleSoldes}>{row.soldes}</td>
                    {(canEdit || canDelete) && (
                      <td className="charroi-actions-cell">
                        <ActionButtons
                          canView={false}
                          canEdit={canEdit}
                          canDelete={canDelete}
                          onEdit={() => {
                            setEditing(row);
                            setModalOpen(true);
                          }}
                          onDelete={() => void handleDelete(row)}
                        />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <TravelFrequencyModal
        open={modalOpen}
        year={year}
        employees={employees}
        extraEmployees={dependants}
        editing={editing}
        parentOptions={parentOptions}
        costCenterSuggestions={costCenterSuggestions}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        onSaved={() => void load()}
      />
    </div>
  );
}
