'use client';

import { useMemo, useState } from 'react';
import {
  maisonEquipmentCompleteness,
  VILLAGE_EQUIPMENT_STATUS_LABELS,
  type VillageEquipmentStatus,
  type VillageEquipmentStoreData,
  type VillageMaisonEquipment,
} from '@/lib/village-equipment-types';
import VillageEquipmentIcon from '@/components/village/VillageEquipmentIcon';
import { confirmDelete, showError } from '@/lib/swal';

type Props = {
  maisonNumero: string;
  data: VillageEquipmentStoreData;
  canEdit: boolean;
  onClose: () => void;
  onChanged: (next: VillageEquipmentStoreData) => void;
};

const EMPTY_FORM = {
  id: '',
  typeId: '',
  dateInstallation: '',
  etat: 'ok' as VillageEquipmentStatus,
  notes: '',
};

function EditIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden>
      <path
        d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RemoveIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden>
      <path
        d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function VillageMaisonEquipmentModal({
  maisonNumero,
  data,
  canEdit,
  onClose,
  onChanged,
}: Props) {
  const items = useMemo(
    () => data.items.filter(
      (item) => item.maisonNumero.trim().toLowerCase() === maisonNumero.trim().toLowerCase(),
    ),
    [data.items, maisonNumero],
  );
  const completeness = maisonEquipmentCompleteness(maisonNumero, data.types, data.items);
  const [form, setForm] = useState({ ...EMPTY_FORM, typeId: data.types[0]?.id || '' });
  const [saving, setSaving] = useState(false);
  const [rowBusy, setRowBusy] = useState<{ id: string; action: 'edit' | 'delete' } | null>(null);
  const actionsLocked = saving || Boolean(rowBusy);

  const editItem = (item: VillageMaisonEquipment) => {
    if (actionsLocked) return;
    setRowBusy({ id: item.id, action: 'edit' });
    setForm({
      id: item.id,
      typeId: item.typeId,
      dateInstallation: item.dateInstallation,
      etat: item.etat,
      notes: item.notes,
    });
    window.setTimeout(() => setRowBusy(null), 280);
  };

  const save = async () => {
    if (!form.typeId) {
      await showError('Choisissez un type d’équipement');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/village/equipements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'item',
          id: form.id || undefined,
          maisonNumero,
          typeId: form.typeId,
          dateInstallation: form.dateInstallation,
          etat: form.etat,
          notes: form.notes,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        await showError(json.error || 'Enregistrement impossible');
        return;
      }
      onChanged(json);
      setForm({ ...EMPTY_FORM, typeId: data.types[0]?.id || '' });
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Enregistrement impossible');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item: VillageMaisonEquipment) => {
    if (actionsLocked) return;
    setRowBusy({ id: item.id, action: 'delete' });
    const type = data.types.find((entry) => entry.id === item.typeId);
    if (!(await confirmDelete('Retirer cet équipement ?', type?.name || item.typeId))) {
      setRowBusy(null);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/village/equipements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'item', action: 'delete', id: item.id }),
      });
      const json = await res.json();
      if (!res.ok) {
        await showError(json.error || 'Suppression impossible');
        return;
      }
      onChanged(json);
      if (form.id === item.id) {
        setForm({ ...EMPTY_FORM, typeId: data.types[0]?.id || '' });
      }
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Suppression impossible');
    } finally {
      setSaving(false);
      setRowBusy(null);
    }
  };

  return (
    <div className="modal-overlay open village-equipment-overlay" onClick={onClose} role="presentation">
      <div
        className="modal modal-lg modal-form village-equipment-modal village-equipment-split-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="village-maison-equipment-title"
      >
        <div className="modal-header">
          <div>
            <h3 id="village-maison-equipment-title">Équipements — Maison {maisonNumero}</h3>
            <p className="text-muted">
              {completeness.complete
                ? 'Maison complète'
                : `Incomplet · manque ${completeness.missing.join(', ') || 'des équipements'}`}
            </p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer">×</button>
        </div>
        <div className="modal-body village-equipment-split-body">
          {canEdit ? (
            <div className="village-equipment-form village-equipment-split-form">
              <h4>{form.id ? 'Modifier l’équipement' : 'Ajouter un équipement'}</h4>
              <div className="village-equipment-form-grid">
                <div className="form-group">
                  <label htmlFor="eq-type">Type</label>
                  <select
                    id="eq-type"
                    value={form.typeId}
                    onChange={(e) => setForm((prev) => ({ ...prev, typeId: e.target.value }))}
                  >
                    {data.types.map((type) => (
                      <option key={type.id} value={type.id}>{type.name}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="eq-etat">État</label>
                  <select
                    id="eq-etat"
                    value={form.etat}
                    onChange={(e) => setForm((prev) => ({ ...prev, etat: e.target.value as VillageEquipmentStatus }))}
                  >
                    <option value="ok">Bon</option>
                    <option value="panne">En panne</option>
                    <option value="absent">Absent</option>
                  </select>
                </div>
                <div className="form-group village-equipment-form-span">
                  <label htmlFor="eq-date">Date d’installation</label>
                  <input
                    id="eq-date"
                    type="date"
                    value={form.dateInstallation}
                    onChange={(e) => setForm((prev) => ({ ...prev, dateInstallation: e.target.value }))}
                  />
                </div>
                <div className="form-group village-equipment-form-span">
                  <label htmlFor="eq-notes">Détails</label>
                  <textarea
                    id="eq-notes"
                    rows={2}
                    value={form.notes}
                    onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
                    placeholder="Puissance, emplacement, observation…"
                  />
                </div>
              </div>
              <div className="village-equipment-form-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={saving}
                  onClick={() => void save()}
                >
                  {saving ? 'Enregistrement…' : (form.id ? 'Enregistrer' : 'Ajouter')}
                </button>
                {form.id ? (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={saving}
                    onClick={() => setForm({ ...EMPTY_FORM, typeId: data.types[0]?.id || '' })}
                  >
                    Nouvel ajout
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="village-equipment-split-table">
            <h4>Équipements de la maison</h4>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>État</th>
                    <th>Date</th>
                    <th>Détails</th>
                    {canEdit ? <th /> : null}
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 5 : 4} className="text-muted">Aucun équipement enregistré.</td>
                    </tr>
                  ) : items.map((item) => {
                    const type = data.types.find((entry) => entry.id === item.typeId);
                    return (
                      <tr key={item.id} className={form.id === item.id ? 'is-selected' : undefined}>
                        <td>
                          <span className="village-equipment-type-cell">
                            <VillageEquipmentIcon typeId={item.typeId} name={type?.name} size={16} />
                            <span>{type?.name || item.typeId}</span>
                          </span>
                        </td>
                        <td>{VILLAGE_EQUIPMENT_STATUS_LABELS[item.etat]}</td>
                        <td>{item.dateInstallation || '—'}</td>
                        <td>{item.notes || '—'}</td>
                        {canEdit ? (
                          <td>
                            <div className="village-equipment-row-actions">
                              <button
                                type="button"
                                className="village-equipment-icon-btn is-edit"
                                title="Modifier"
                                aria-label="Modifier"
                                disabled={actionsLocked}
                                onClick={() => editItem(item)}
                              >
                                {rowBusy?.id === item.id && rowBusy.action === 'edit'
                                  ? <span className="btn-spinner" aria-hidden="true" />
                                  : <EditIcon />}
                              </button>
                              <button
                                type="button"
                                className="village-equipment-icon-btn is-delete"
                                title="Retirer"
                                aria-label="Retirer"
                                disabled={actionsLocked}
                                onClick={() => void remove(item)}
                              >
                                {rowBusy?.id === item.id && rowBusy.action === 'delete'
                                  ? <span className="btn-spinner" aria-hidden="true" />
                                  : <RemoveIcon />}
                              </button>
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-outline" onClick={onClose}>Fermer</button>
        </div>
      </div>
    </div>
  );
}
