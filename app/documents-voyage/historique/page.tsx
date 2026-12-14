'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import PermissionGate from '@/components/PermissionGate';
import RefreshButton from '@/components/RefreshButton';
import ActionButtons from '@/components/ActionButtons';
import RowContextMenu, { type ContextMenuItem } from '@/components/RowContextMenu';
import TableHeaderFilter from '@/components/TableHeaderFilter';
import TravelHistoryDetailModal from '@/components/travel/TravelHistoryDetailModal';
import { IconDataTable, IconEtablir } from '@/components/travel/TravelVoyageIcons';
import { usePermissions } from '@/contexts/PermissionContext';
import { extractTravelDepartmentName } from '@/lib/travel-history-utils';
import type { TravelHistoryData, TravelHistoryRow } from '@/lib/travel-history-types';
import { confirmDelete, showError } from '@/lib/swal';
import {
  buildColumnFilterValues,
  countActiveColumnFilters,
  matchesColumnFilter,
} from '@/lib/table-column-filters';

type FilterKey =
  | 'date'
  | 'ref'
  | 'type'
  | 'employee'
  | 'department'
  | 'travelDates'
  | 'tripDays'
  | 'totalBudget';

const EMPTY_FILTERS: Record<FilterKey, string[]> = {
  date: [],
  ref: [],
  type: [],
  employee: [],
  department: [],
  travelDates: [],
  tripDays: [],
  totalBudget: [],
};

function formatOrderType(value?: string): string {
  if (value === 'collectif') return 'Collectif';
  if (value === 'individuel') return 'Individuel';
  return '—';
}

function formatDate(value: string): string {
  if (!value) return '—';
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
    const date = new Date(`${value.slice(0, 10)}T00:00:00`);
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString('fr-FR');
    }
  }
  return value;
}

function formatMoney(value: number): string {
  return value.toLocaleString('fr-FR', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export default function HistoriqueVoyagesPage() {
  const router = useRouter();
  const { can } = usePermissions();
  const [data, setData] = useState<TravelHistoryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRow, setSelectedRow] = useState<TravelHistoryRow | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: TravelHistoryRow;
  } | null>(null);
  const [search, setSearch] = useState('');
  const [colFilters, setColFilters] = useState<Record<FilterKey, string[]>>(EMPTY_FILTERS);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/travel/history');
      const json = await res.json();
      if (!res.ok) {
        setData(null);
        setError(json.error || 'Erreur de chargement');
        return;
      }
      setData(json as TravelHistoryData);
    } catch {
      setData(null);
      setError('Erreur de chargement');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleView = (row: TravelHistoryRow) => {
    setSelectedRow(row);
  };

  const handleEdit = (row: TravelHistoryRow) => {
    router.push(`/documents-voyage/etablir?ref=${encodeURIComponent(row.ref)}`);
  };

  const handleDelete = async (row: TravelHistoryRow) => {
    const confirmed = await confirmDelete(
      'Supprimer cette mission ?',
      `${row.ref} — ${row.employee}`,
    );
    if (!confirmed) return;

    const params = new URLSearchParams({
      ref: row.ref,
      rowIndex: String(row.rowIndex),
    });

    try {
      const res = await fetch(`/api/travel/history?${params.toString()}`, {
        method: 'DELETE',
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        await showError(json.error || 'Suppression impossible');
        return;
      }
      if (selectedRow?.ref === row.ref) setSelectedRow(null);
      await load(true);
    } catch {
      await showError('Suppression impossible');
    }
  };

  const getContextMenuItems = (row: TravelHistoryRow): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [];
    if (can('travel.historique', 'view')) {
      items.push({
        id: 'view',
        label: 'Visualiser',
        icon: 'view',
        onClick: () => handleView(row),
      });
    }
    if (can('travel.historique', 'edit')) {
      items.push({
        id: 'edit',
        label: 'Modifier',
        icon: 'edit',
        onClick: () => handleEdit(row),
      });
    }
    if (can('travel.historique', 'delete')) {
      items.push({
        id: 'delete',
        label: 'Supprimer',
        icon: 'delete',
        danger: true,
        onClick: () => void handleDelete(row),
      });
    }
    return items;
  };

  const contextMenuItems = useMemo(
    () => (contextMenu ? getContextMenuItems(contextMenu.row) : []),
    [contextMenu, can, selectedRow],
  );

  const canViewHistory = can('travel.historique', 'view');
  const canEditHistory = can('travel.historique', 'edit');
  const canDeleteHistory = can('travel.historique', 'delete');
  const showHistoryActions = canViewHistory || canEditHistory || canDeleteHistory;

  const rows = data?.rows ?? [];

  const toolbarFiltered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      const department = extractTravelDepartmentName(row.department).toLowerCase();
      return (
        row.ref.toLowerCase().includes(query) ||
        row.employee.toLowerCase().includes(query) ||
        department.includes(query) ||
        row.travelDates.toLowerCase().includes(query) ||
        formatOrderType(row.type).toLowerCase().includes(query) ||
        formatDate(row.date).toLowerCase().includes(query) ||
        String(row.tripDays).includes(query) ||
        formatMoney(row.totalBudget).toLowerCase().includes(query)
      );
    });
  }, [rows, search]);

  const filterValues = useMemo(
    () =>
      buildColumnFilterValues(toolbarFiltered, {
        date: (row) => formatDate(row.date),
        ref: (row) => row.ref,
        type: (row) => formatOrderType(row.type),
        employee: (row) => row.employee,
        department: (row) => extractTravelDepartmentName(row.department),
        travelDates: (row) => row.travelDates,
        tripDays: (row) => String(row.tripDays),
        totalBudget: (row) => formatMoney(row.totalBudget),
      }),
    [toolbarFiltered],
  );

  const filteredRows = useMemo(
    () =>
      toolbarFiltered.filter(
        (row) =>
          matchesColumnFilter(colFilters.date, formatDate(row.date)) &&
          matchesColumnFilter(colFilters.ref, row.ref) &&
          matchesColumnFilter(colFilters.type, formatOrderType(row.type)) &&
          matchesColumnFilter(colFilters.employee, row.employee) &&
          matchesColumnFilter(
            colFilters.department,
            extractTravelDepartmentName(row.department),
          ) &&
          matchesColumnFilter(colFilters.travelDates, row.travelDates) &&
          matchesColumnFilter(colFilters.tripDays, String(row.tripDays)) &&
          matchesColumnFilter(colFilters.totalBudget, formatMoney(row.totalBudget)),
      ),
    [toolbarFiltered, colFilters],
  );

  const activeFilterCount = useMemo(() => countActiveColumnFilters(colFilters), [colFilters]);

  const setColFilter = (key: FilterKey) => (next: string[]) => {
    setColFilters((prev) => ({ ...prev, [key]: next }));
  };

  if (loading) return <div className="loading">Chargement...</div>;

  return (
    <PermissionGate menuId="travel.historique" action="view">
    <div className="travel-history-page">
      <div className="travel-history-sticky">
        <div className="page-header page-header-with-tabs travel-history-header">
          <div>
            <div className="page-header-title-row">
              <h2>Voyage</h2>
              <RefreshButton onClick={() => load(true)} loading={refreshing} />
            </div>
            <p>{rows.length} mission{rows.length > 1 ? 's' : ''} enregistrée{rows.length > 1 ? 's' : ''}</p>
          </div>
          <div className="travel-history-header-actions">
            <Link href="/documents" className="btn btn-secondary btn-sm" prefetch={false}>
              ← Documents
            </Link>
            <div className="tabs header-tabs header-tabs-dashboard header-tabs-compact travel-history-tabs">
              <button type="button" className="tab-btn tab-btn-sm tab-btn-icon tab-btn-dashboard active">
                <IconDataTable size={16} />
                Documents émis
              </button>
              <PermissionGate menuId="travel.etablir" action="create">
                <Link
                  href="/documents-voyage/etablir"
                  className="tab-btn tab-btn-sm tab-btn-icon tab-btn-dashboard"
                >
                  <IconEtablir size={16} />
                  Formulaire
                </Link>
              </PermissionGate>
            </div>
          </div>
        </div>
      </div>

      <div className="travel-history-body">
        {error && <div className="alert alert-danger">{error}</div>}

        <div className="panel">
            {rows.length === 0 ? (
              <p className="empty-state">
                Aucune mission enregistrée. Commencez par établir un dossier de voyage.
              </p>
            ) : (
              <>
                <div className="travel-history-table-toolbar">
                  <input
                    type="search"
                    className="search-input travel-history-search-input"
                    placeholder="Rechercher une mission, un employé, une référence…"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                  <span className="toolbar-count">
                    {filteredRows.length} / {rows.length} mission{rows.length > 1 ? 's' : ''}
                  </span>
                  {activeFilterCount > 0 ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setColFilters(EMPTY_FILTERS)}
                    >
                      Effacer les filtres ({activeFilterCount})
                    </button>
                  ) : null}
                </div>
                <div className="table-wrap">
                  <table className="travel-history-table">
                    <thead>
                      <tr>
                        <th className="th-filter">
                          <TableHeaderFilter
                            label="Date"
                            values={filterValues.date}
                            selected={colFilters.date}
                            onChange={setColFilter('date')}
                          />
                        </th>
                        <th className="th-filter">
                          <TableHeaderFilter
                            label="ref"
                            values={filterValues.ref}
                            selected={colFilters.ref}
                            onChange={setColFilter('ref')}
                          />
                        </th>
                        <th className="th-filter">
                          <TableHeaderFilter
                            label="Type"
                            values={filterValues.type}
                            selected={colFilters.type}
                            onChange={setColFilter('type')}
                          />
                        </th>
                        <th className="th-filter">
                          <TableHeaderFilter
                            label="Employé"
                            values={filterValues.employee}
                            selected={colFilters.employee}
                            onChange={setColFilter('employee')}
                          />
                        </th>
                        <th className="th-filter">
                          <TableHeaderFilter
                            label="Département"
                            values={filterValues.department}
                            selected={colFilters.department}
                            onChange={setColFilter('department')}
                          />
                        </th>
                        <th className="th-filter">
                          <TableHeaderFilter
                            label="Dates voyage"
                            values={filterValues.travelDates}
                            selected={colFilters.travelDates}
                            onChange={setColFilter('travelDates')}
                          />
                        </th>
                        <th className="th-filter">
                          <TableHeaderFilter
                            label="Nombre de jours"
                            values={filterValues.tripDays}
                            selected={colFilters.tripDays}
                            onChange={setColFilter('tripDays')}
                          />
                        </th>
                        <th className="th-filter travel-history-budget-col">
                          <TableHeaderFilter
                            label="Total budget"
                            values={filterValues.totalBudget}
                            selected={colFilters.totalBudget}
                            onChange={setColFilter('totalBudget')}
                          />
                        </th>
                        {showHistoryActions && <th className="travel-history-actions-col">Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td colSpan={showHistoryActions ? 9 : 8} className="travel-history-empty-filter">
                            Aucun résultat pour « {search} »
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((row) => (
                          <tr
                            key={`${row.ref}-${row.rowIndex}`}
                            className="travel-history-data-row"
                            onContextMenu={(event) => {
                              event.preventDefault();
                              const items = getContextMenuItems(row);
                              if (items.length === 0) return;
                              setContextMenu({ x: event.clientX, y: event.clientY, row });
                            }}
                          >
                            <td>{formatDate(row.date)}</td>
                            <td>
                              <button
                                type="button"
                                className="travel-history-ref-btn"
                                onClick={() => handleView(row)}
                              >
                                {row.ref}
                              </button>
                            </td>
                            <td>{formatOrderType(row.type)}</td>
                            <td>{row.employee}</td>
                            <td>{extractTravelDepartmentName(row.department)}</td>
                            <td>{row.travelDates}</td>
                            <td>{row.tripDays}</td>
                            <td className="travel-history-budget-cell">{formatMoney(row.totalBudget)}</td>
                            {showHistoryActions && (
                              <td className="travel-history-actions-cell">
                                <ActionButtons
                                  canView={canViewHistory}
                                  canEdit={canEditHistory}
                                  canDelete={canDeleteHistory}
                                  onView={() => handleView(row)}
                                  onEdit={() => handleEdit(row)}
                                  onDelete={() => void handleDelete(row)}
                                />
                              </td>
                            )}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
        </div>
      </div>

      {contextMenu && contextMenuItems.length > 0 && (
        <RowContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
          items={contextMenuItems}
        />
      )}

      <TravelHistoryDetailModal
        row={selectedRow}
        onClose={() => setSelectedRow(null)}
        onEdit={canEditHistory ? handleEdit : undefined}
      />
    </div>
    </PermissionGate>
  );
}
