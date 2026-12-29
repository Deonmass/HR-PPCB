'use client';

import { useMemo, useState } from 'react';
import {
  maisonEquipmentCompleteness,
  VILLAGE_EQUIPMENT_STATUS_LABELS,
  type VillageEquipmentStoreData,
  type VillageEquipmentType,
} from '@/lib/village-equipment-types';
import { confirmDelete, showError } from '@/lib/swal';

type Props = {
  data: VillageEquipmentStoreData;
  maisonNumeros: string[];
  canEdit: boolean;
  onClose: () => void;
  onChanged: (next: VillageEquipmentStoreData) => void;
};

export default function VillageEquipmentCatalogModal({
  data,
  maisonNumeros,
  canEdit,
  onClose,
  onChanged,
}: Props) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<VillageEquipmentType | null>(null);

  const inventory = useMemo(() => {
    return maisonNumeros.map((numero) => {
      const completeness = maisonEquipmentCompleteness(numero, data.types, data.items);
      const items = data.items.filter(
        (item) => item.maisonNumero.trim().toLowerCase() === numero.trim().toLowerCase(),
      );
      return { numero, completeness, items };
    });
  }, [data, maisonNumeros]);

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
        className="modal modal-lg modal-form village-equipment-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="village-equipment-catalog-title"
      >
        <div className="modal-header">
          <h3 id="village-equipment-catalog-title">Base des équipements</h3>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer">×</button>
        </div>
        <div className="modal-body">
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

          <section className="village-equipment-section">
            <h4>Inventaire par maison</h4>
            <div className="table-wrap village-equipment-inventory">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Maison</th>
                    <th>État</th>
                    <th>Équipements</th>
                  </tr>
                </thead>
                <tbody>
                  {inventory.map((row) => (
                    <tr key={row.numero}>
                      <td>{row.numero}</td>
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
        </div>
      </div>
    </div>
  );
}
