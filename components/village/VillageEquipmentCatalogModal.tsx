'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  maisonEquipmentCompleteness,
  VILLAGE_EQUIPMENT_STATUS_LABELS,
  type VillageEquipmentStoreData,
  type VillageEquipmentType,
} from '@/lib/village-equipment-types';
import { confirmDelete, showError } from '@/lib/swal';

export type VillageEquipmentCatalogTab = 'base' | 'inventaire' | 'maisons';
export type VillageEquipmentMaisonFilter = 'tous' | 'complet' | 'incomplet';

export type VillageEquipmentCatalogMaison = {
  numero: string;
  type: string;
  occupant: string;
};

type Props = {
  data: VillageEquipmentStoreData;
  maisons: VillageEquipmentCatalogMaison[];
  canEdit: boolean;
  initialTab?: VillageEquipmentCatalogTab;
  initialMaisonFilter?: VillageEquipmentMaisonFilter;
  onClose: () => void;
  onChanged: (next: VillageEquipmentStoreData) => void;
};

const TABS: Array<{ id: VillageEquipmentCatalogTab; label: string }> = [
  { id: 'base', label: 'Base' },
  { id: 'inventaire', label: 'Inventaire' },
  { id: 'maisons', label: 'Maisons' },
];

export default function VillageEquipmentCatalogModal({
  data,
  maisons,
  canEdit,
  initialTab = 'base',
  initialMaisonFilter = 'tous',
  onClose,
  onChanged,
}: Props) {
  const [tab, setTab] = useState<VillageEquipmentCatalogTab>(initialTab);
  const [maisonFilter, setMaisonFilter] = useState<VillageEquipmentMaisonFilter>(initialMaisonFilter);
  const [maisonSearch, setMaisonSearch] = useState('');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<VillageEquipmentType | null>(null);

  useEffect(() => {
    setTab(initialTab);
    setMaisonFilter(initialMaisonFilter);
    setMaisonSearch('');
  }, [initialTab, initialMaisonFilter]);

  const inventory = useMemo(() => {
    return maisons.map((maison) => {
      const completeness = maisonEquipmentCompleteness(maison.numero, data.types, data.items);
      const items = data.items.filter(
        (item) => item.maisonNumero.trim().toLowerCase() === maison.numero.trim().toLowerCase(),
      );
      return { ...maison, completeness, items };
    });
  }, [data, maisons]);

  const maisonRows = useMemo(() => {
    const query = maisonSearch.trim().toLowerCase();
    return inventory.filter((row) => {
      if (maisonFilter === 'complet' && !row.completeness.complete) return false;
      if (maisonFilter === 'incomplet' && row.completeness.complete) return false;
      if (!query) return true;
      const haystack = [
        row.numero,
        row.type,
        row.occupant,
        row.completeness.complete ? 'complet' : 'incomplet',
        row.completeness.missing.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [inventory, maisonFilter, maisonSearch]);

  const completeCount = inventory.filter((row) => row.completeness.complete).length;
  const incompleteCount = inventory.length - completeCount;

  const saveType = async () => {
    const label = name.trim();
    if (!label) {
      await showError('Indiquez le nom de l’équipement');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/village/equipements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'type',
          id: editing?.id,
          name: label,
          required: editing?.required ?? true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        await showError(json.error || 'Enregistrement impossible');
        return;
      }
      onChanged(json);
      setName('');
      setEditing(null);
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Enregistrement impossible');
    } finally {
      setSaving(false);
    }
  };

  const toggleRequired = async (type: VillageEquipmentType) => {
    setSaving(true);
    try {
      const res = await fetch('/api/village/equipements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'type',
          id: type.id,
          name: type.name,
          required: !type.required,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        await showError(json.error || 'Mise à jour impossible');
        return;
      }
      onChanged(json);
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Mise à jour impossible');
    } finally {
      setSaving(false);
    }
  };

  const removeType = async (type: VillageEquipmentType) => {
    if (!(await confirmDelete('Supprimer cet équipement de la base ?', type.name))) return;
    setSaving(true);
    try {
      const res = await fetch('/api/village/equipements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'type', action: 'delete', id: type.id }),
      });
      const json = await res.json();
      if (!res.ok) {
        await showError(json.error || 'Suppression impossible');
        return;
      }
      onChanged(json);
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Suppression impossible');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay open village-equipment-overlay" onClick={onClose} role="presentation">
      <div
        className="modal modal-lg modal-form village-equipment-modal village-equipment-catalog-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="village-equipment-catalog-title"
      >
        <div className="modal-header">
          <h3 id="village-equipment-catalog-title">Équipements</h3>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer">×</button>
        </div>
        <div className="village-equipment-catalog-tabs" role="tablist" aria-label="Onglets équipements">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              className={`modal-tab-btn${tab === entry.id ? ' active' : ''}`}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <div className="modal-body">
          {tab === 'base' ? (
            <section className="village-equipment-section">
              <h4>Types d’équipement</h4>
              <p className="text-muted">Les types requis servent à classer une maison complète ou incomplète.</p>
              <div className="village-equipment-type-list">
                {data.types.map((type) => (
                  <div key={type.id} className="village-equipment-type-row">
                    <strong>{type.name}</strong>
                    <span className={`village-equipment-pill${type.required ? ' is-required' : ''}`}>
                      {type.required ? 'Requis' : 'Optionnel'}
                    </span>
                    {canEdit ? (
                      <div className="village-equipment-type-actions">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={saving}
                          onClick={() => {
                            setEditing(type);
                            setName(type.name);
                          }}
                        >
                          Modifier
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={saving}
                          onClick={() => void toggleRequired(type)}
                        >
                          {type.required ? 'Rendre optionnel' : 'Rendre requis'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={saving}
                          onClick={() => void removeType(type)}
                        >
                          Supprimer
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
              {canEdit ? (
                <div className="village-equipment-add-type">
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={editing ? 'Nouveau nom' : 'Ex. Climatisation AC'}
                  />
                  <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void saveType()}>
                    {editing ? 'Enregistrer' : 'Ajouter'}
                  </button>
                  {editing ? (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        setEditing(null);
                        setName('');
                      }}
                    >
                      Annuler
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {tab === 'inventaire' ? (
            <section className="village-equipment-section">
              <h4>Inventaire par maison</h4>
              <div className="table-wrap village-equipment-inventory">
                <table className="data-table village-equipment-wrap-table">
                  <thead>
                    <tr>
                      <th>Maison</th>
                      <th>Occupant</th>
                      <th>État</th>
                      <th>Équipements</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventory.map((row) => (
                      <tr key={row.numero}>
                        <td>{row.numero}</td>
                        <td>{row.occupant || '—'}</td>
                        <td>
                          <span className={`village-equipment-pill${row.completeness.complete ? ' is-complete' : ' is-incomplete'}`}>
                            {row.completeness.complete ? 'Complet' : 'Incomplet'}
                          </span>
                        </td>
                        <td>
                          {row.items.length === 0
                            ? '—'
                            : row.items.map((item) => {
                              const type = data.types.find((entry) => entry.id === item.typeId);
                              return `${type?.name || item.typeId} (${VILLAGE_EQUIPMENT_STATUS_LABELS[item.etat]})`;
                            }).join(' · ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {tab === 'maisons' ? (
            <section className="village-equipment-section">
              <h4>
                {maisonFilter === 'complet'
                  ? 'Maisons — équipements complets'
                  : maisonFilter === 'incomplet'
                    ? 'Maisons — équipements incomplets'
                    : 'Maisons — équipements'}
              </h4>
              <div className="village-equipment-maison-toolbar">
                <input
                  className="search-input"
                  value={maisonSearch}
                  onChange={(e) => setMaisonSearch(e.target.value)}
                  placeholder="Rechercher maison, occupant, type…"
                />
                <div className="village-equipment-maison-filters" role="group" aria-label="Filtrer les maisons">
                  <button
                    type="button"
                    className={`dashboard-list-chip${maisonFilter === 'tous' ? ' is-active' : ''}`}
                    onClick={() => setMaisonFilter('tous')}
                  >
                    Tous
                    <span className="dashboard-list-chip-count">{inventory.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`dashboard-list-chip${maisonFilter === 'complet' ? ' is-active' : ''}`}
                    onClick={() => setMaisonFilter('complet')}
                  >
                    Complets
                    <span className="dashboard-list-chip-count">{completeCount}</span>
                  </button>
                  <button
                    type="button"
                    className={`dashboard-list-chip${maisonFilter === 'incomplet' ? ' is-active' : ''}`}
                    onClick={() => setMaisonFilter('incomplet')}
                  >
                    Incomplets
                    <span className="dashboard-list-chip-count">{incompleteCount}</span>
                  </button>
                </div>
              </div>
              <div className="table-wrap village-equipment-inventory village-equipment-maisons-table">
                <table className="data-table village-equipment-wrap-table">
                  <thead>
                    <tr>
                      <th>Maison</th>
                      <th>Type</th>
                      <th>Occupant</th>
                      <th>Équipements</th>
                      <th>Manquants</th>
                    </tr>
                  </thead>
                  <tbody>
                    {maisonRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="text-muted">Aucune maison à afficher.</td>
                      </tr>
                    ) : maisonRows.map((row) => (
                      <tr key={row.numero}>
                        <td>{row.numero}</td>
                        <td>{row.type || '—'}</td>
                        <td>{row.occupant || '—'}</td>
                        <td>
                          <span className={`village-equipment-pill${row.completeness.complete ? ' is-complete' : ' is-incomplete'}`}>
                            {row.completeness.complete ? 'Complet' : 'Incomplet'}
                          </span>
                        </td>
                        <td>{row.completeness.missing.join(', ') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
