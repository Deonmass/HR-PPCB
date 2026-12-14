'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ActionButtons from '@/components/ActionButtons';
import DashboardListModal, {
  type DashboardListColumn,
  type DashboardListRow,
} from '@/components/DashboardListModal';
import TravelFrequencyModal from '@/components/travel/TravelFrequencyModal';
import type { ProtocolVoyageCout } from '@/lib/protocol-voyage-types';
import {
  frequencyTableDisplay,
  type TravelFrequencyComputedRow,
  type TravelFrequencyTrip,
  type TravelFrequencyYearData,
} from '@/lib/travel-frequency';
import { confirmDelete, showError, showSuccess } from '@/lib/swal';
import type { Employee } from '@/lib/types';

function formatDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
}

function moneyLabel(value: number | undefined): string {
  const amount = Number(value) || 0;
  return `$${Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

interface Props {
  year: number;
  month: number;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  employees: Employee[];
  dependants: Employee[];
  costCenterSuggestions: string[];
  voyages: ProtocolVoyageCout[];
  onEditVoyage: (item: ProtocolVoyageCout) => void;
  onVoyageChanged: () => void;
}

export default function ProtocolFrequencyPanel({
  year,
  month,
  canCreate,
  canEdit,
  canDelete,
  employees,
  dependants,
  costCenterSuggestions,
  voyages,
  onEditVoyage,
  onVoyageChanged,
}: Props) {
  const [data, setData] = useState<TravelFrequencyYearData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TravelFrequencyComputedRow | null>(null);
  const [drill, setDrill] = useState<{ title: string; trips: TravelFrequencyTrip[] } | null>(null);
  const [search, setSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const [deletingTripId, setDeletingTripId] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/protocol/voyages/frequency?year=${year}&month=${month}`);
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
      if (!silent) setLoading(false);
    }
  }, [month, year]);

  useEffect(() => {
    void load();
  }, [load]);

  const voyageStamp = voyages.map((voyage) => `${voyage.id}:${voyage.coutTotal}:${voyage.voyageur}`).join('|');
  const skipVoyageReload = useRef(true);
  useEffect(() => {
    if (skipVoyageReload.current) {
      skipVoyageReload.current = false;
      return;
    }
    void load(true);
  }, [load, voyageStamp]);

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

  const voyageById = useMemo(() => {
    const map = new Map<string, ProtocolVoyageCout>();
    for (const voyage of voyages) map.set(voyage.id, voyage);
    return map;
  }, [voyages]);

  const tripColumns = useMemo<DashboardListColumn[]>(() => {
    const columns: DashboardListColumn[] = [
      { key: 'date', label: 'Date' },
      { key: 'voyageur', label: 'Voyageur' },
      { key: 'destination', label: 'Destination' },
      { key: 'departement', label: 'Département' },
      { key: 'centreCout', label: 'Centre de coût' },
      { key: 'billets', label: 'Billets', align: 'right' },
      { key: 'total', label: 'Total', align: 'right' },
    ];
    if (canEdit || canDelete) {
      columns.push({ key: 'actions', label: 'Actions', filterable: false, align: 'center' });
    }
    return columns;
  }, [canDelete, canEdit]);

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

  const handleDeleteTrip = async (trip: TravelFrequencyTrip) => {
    const voyage = voyageById.get(trip.id);
    if (!voyage) return;
    const confirmed = await confirmDelete(
      'Supprimer ce voyage ?',
      `${voyage.numero} — ${voyage.voyageur}`,
    );
    if (!confirmed) return;
    setDeletingTripId(trip.id);
    try {
      const res = await fetch(`/api/protocol/voyages/${encodeURIComponent(voyage.id)}`, { method: 'DELETE' });
      if (!res.ok) {
        const json = await res.json().catch(() => ({})) as { error?: string };
        await showError(json.error || 'Suppression impossible');
        return;
      }
      await showSuccess('Voyage supprimé');
      setDrill((current) => current
        ? { ...current, trips: current.trips.filter((item) => item.id !== trip.id) }
        : current);
      onVoyageChanged();
    } catch {
      await showError('Suppression impossible');
    } finally {
      setDeletingTripId(null);
    }
  };

  const drillRows: DashboardListRow[] = (drill?.trips ?? []).map((trip, index) => {
    const voyage = voyageById.get(trip.id);
    return {
      id: trip.id || `${trip.date}-${index}`,
      cells: {
        date: formatDate(trip.date),
        voyageur: trip.voyageur,
        destination: trip.destination || '—',
        departement: trip.departement?.trim() || '—',
        centreCout: trip.centreCout?.trim() || '—',
        billets: moneyLabel(trip.ticketAvion),
        total: moneyLabel(trip.coutTotal),
        actions: voyage && (canEdit || canDelete) ? (
          <ActionButtons
            canView={false}
            canEdit={canEdit}
            canDelete={canDelete}
            deleting={deletingTripId === trip.id}
            onEdit={() => {
              setDrill(null);
              onEditVoyage(voyage);
            }}
            onDelete={() => void handleDeleteTrip(trip)}
          />
        ) : '—',
      },
    };
  });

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
              {importing ? <span className="btn-spinner" aria-hidden="true" /> : (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
              )}
              <span>{importing ? 'Import…' : 'Importer'}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm btn-with-icon"
              title="Ajouter une ligne"
              onClick={() => {
                setEditing(null);
                setModalOpen(true);
              }}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span>Ajouter une ligne</span>
            </button>
          </>
        ) : null}
      </div>
      {error ? <div className="alert alert-danger">{error}</div> : null}
      {loading ? (
        <div
          className="table-wrap charroi-table-wrap protocol-voyage-frequency-table protocol-frequency-skeleton"
          aria-busy="true"
          aria-label="Chargement des fréquences"
        >
          <table className="data-table charroi-table protocol-voyage-table travel-frequency-table">
            <thead>
              <tr>
                {['Sr', 'Matricule', 'Cost Center', 'Nom', 'Dépendants', 'Destination', 'Total billet', 'Utilisé', 'Soldes', ''].map((label, index) => (
                  <th key={`${label}-${index}`}>{label || <span className="protocol-frequency-sk is-xs" />}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 10 }, (_, row) => (
                <tr key={row}>
                  <td><span className="protocol-frequency-sk is-xs" /></td>
                  <td><span className="protocol-frequency-sk is-sm" /></td>
                  <td><span className="protocol-frequency-sk is-sm" /></td>
                  <td><span className="protocol-frequency-sk is-lg" /></td>
                  <td><span className="protocol-frequency-sk is-md" /></td>
                  <td><span className="protocol-frequency-sk is-md" /></td>
                  <td><span className="protocol-frequency-sk is-xs" /></td>
                  <td><span className="protocol-frequency-sk is-xs" /></td>
                  <td><span className="protocol-frequency-sk is-xs" /></td>
                  <td><span className="protocol-frequency-sk is-actions" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
                <th>Utilisé</th>
                <th>Soldes</th>
                {(canEdit || canDelete) && <th />}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, index) => {
                const display = frequencyTableDisplay(row, rows, employees);
                const exhausted = row.soldes <= 0;
                return (
                  <tr
                    key={row.id}
                    className={[
                      row.kind === 'dependant' ? 'is-dependant-row' : '',
                      exhausted ? 'is-quota-exhausted' : '',
                    ].filter(Boolean).join(' ') || undefined}
                  >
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
                    <td>
                      <button
                        type="button"
                        className="dependants-kpi-clickable protocol-frequency-utilise"
                        title={`Voir la liste — Voyages utilisés · ${display.agentNom}${display.dependantNom ? ` · ${display.dependantNom}` : ''}`}
                        onClick={() => setDrill({
                          title: `Voir la liste — Voyages utilisés · ${display.agentNom}${display.dependantNom ? ` · ${display.dependantNom}` : ''}`,
                          trips: row.trips ?? [],
                        })}
                      >
                        {row.utilise}
                      </button>
                    </td>
                    <td>{row.soldes}</td>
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
      {drill ? (
        <DashboardListModal
          className="protocol-frequency-trips-modal"
          title={drill.title}
          columns={tripColumns}
          rows={drillRows}
          searchPlaceholder="Rechercher un voyage…"
          onClose={() => setDrill(null)}
        />
      ) : null}
    </div>
  );
}
